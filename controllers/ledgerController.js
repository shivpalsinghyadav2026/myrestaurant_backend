const mongoose = require('mongoose');
const crypto = require('crypto');
const CreditCustomer = require('../models/CreditCustomer');
const LedgerEntry = require('../models/LedgerEntry');
const Order = require('../models/Order');
const OrderTransaction = require('../models/OrderTransaction');
const withMongoTransaction = require('../utils/withMongoTransaction');
const { publishRestaurantEvent } = require('../utils/realtime');
const rid = (req) => req.user.restaurant;
const money = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const normalizePhone = (value) => {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('977') && digits.length === 13) digits = digits.slice(3);
  return digits;
};
const validNepalPhone = (phone) => /^(?:96[12]|97[02456]|98[0124568])\d{7}$/.test(phone);
const paymentStatusFor = (amountPaid, amountRefunded, grandTotal) => {
  const paid = money(amountPaid - amountRefunded);
  if (amountRefunded > 0 && paid <= 0) return 'Refunded';
  if (paid <= 0) return 'Unpaid';
  return paid + 0.001 < grandTotal ? 'Partial' : 'Paid';
};

exports.createCustomer = async (req, res) => {
  const { name, address = '', creditLimit = null } = req.body;
  const phone = normalizePhone(req.body.phone);
  if (!name || !validNepalPhone(phone)) return res.status(400).json({ success: false, message: 'Enter the customer name and a valid 10-digit Nepal mobile number.' });
  try {
    const customer = await CreditCustomer.create({ restaurantId: rid(req), name, phone, address, creditLimit: creditLimit === '' ? null : creditLimit });
    res.status(201).json({ success: true, customer });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'A credit customer with this phone already exists.' });
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.customers = async (req, res) => {
  const filter = { restaurantId: rid(req) };
  if (req.query.status === 'Active') filter.status = 'Active';
  if (req.query.search) filter.$or = [{ name: { $regex: String(req.query.search).slice(0, 100), $options: 'i' } }, { phone: { $regex: String(req.query.search).replace(/\D/g, '').slice(0, 15), $options: 'i' } }];
  if (req.query.hasDue === 'true') filter.totalDue = { $gt: 0 };
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const [customers, total] = await Promise.all([CreditCustomer.find(filter).sort({ name: 1 }).skip((page - 1) * limit).limit(limit), CreditCustomer.countDocuments(filter)]);
  res.json({ success: true, customers, page, limit, total });
};

exports.customer = async (req, res) => {
  const customer = await CreditCustomer.findOne({ _id: req.params.id, restaurantId: rid(req) });
  if (!customer) return res.status(404).json({ success: false, message: 'Customer not found.' });
  const filter = { restaurantId: rid(req), customerId: customer._id };
  if (req.query.type) filter.type = req.query.type;
  if (req.query.from || req.query.to) {
    filter.date = {};
    if (req.query.from) filter.date.$gte = new Date(req.query.from);
    if (req.query.to) filter.date.$lte = new Date(req.query.to);
  }
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const [history, total] = await Promise.all([
    LedgerEntry.find(filter).populate('orderId', 'orderNumber').sort({ date: -1 }).skip((page - 1) * limit).limit(limit),
    LedgerEntry.countDocuments(filter),
  ]);
  res.json({ success: true, customer, history, page, limit, total });
};

exports.updateCustomer = async (req, res) => {
  const customer = await CreditCustomer.findOne({ _id: req.params.id, restaurantId: rid(req) });
  if (!customer) return res.status(404).json({ success: false, message: 'Customer not found.' });
  if (req.body.phone !== undefined) {
    const phone = normalizePhone(req.body.phone);
    if (!validNepalPhone(phone)) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Nepal mobile number.' });
    customer.phone = phone;
  }
  ['name', 'address', 'creditLimit', 'status'].forEach((key) => { if (req.body[key] !== undefined) customer[key] = req.body[key]; });
  await customer.save();
  res.json({ success: true, customer });
};

exports.payment = async (req, res) => {
  const amount = money(req.body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ success: false, message: 'A positive payment amount is required.' });
  const paymentMode = String(req.body.paymentMode || 'cash');
  if (!['cash', 'UPI', 'card', 'bank'].includes(paymentMode)) return res.status(400).json({ success: false, message: 'Select a valid payment method.' });
  const requestKey = String(req.get('Idempotency-Key') || '').trim();
  if (requestKey.length < 8 || requestKey.length > 128) return res.status(400).json({ success: false, message: 'A valid payment request key is required.' });
  try {
    const result = await withMongoTransaction(async (session) => {
      const customer = await CreditCustomer.findOne({ _id: req.params.id, restaurantId: rid(req) }).session(session);
      if (!customer) throw Object.assign(new Error('Customer not found.'), { status: 404 });
      const prior = await LedgerEntry.findOne({ restaurantId: rid(req), type: 'PAYMENT', requestKey }).session(session);
      if (prior) {
        if (String(prior.customerId) !== String(customer._id)) throw Object.assign(new Error('This payment request key was already used for another customer.'), { status: 409 });
        const group = await LedgerEntry.find({ restaurantId: rid(req), customerId: customer._id, type: 'PAYMENT', requestKey }).session(session);
        const recordedAmount = money(group.reduce((sum, entry) => sum + entry.amount, 0));
        if (recordedAmount !== amount || group.some((entry) => entry.paymentMode !== paymentMode)) throw Object.assign(new Error('This payment request key was already used for a different payment.'), { status: 409 });
        return { customer, allocations: group.filter((entry) => entry.orderId).map((entry) => ({ orderId: entry.orderId, amount: entry.amount })), replayed: true };
      }
      if (amount > customer.totalDue) throw Object.assign(new Error('Payment cannot exceed the due amount.'), { status: 400 });
      const entries = await LedgerEntry.find({ restaurantId: rid(req), customerId: customer._id, type: { $in: ['CREDIT_SALE', 'PAYMENT'] }, orderId: { $ne: null } }).sort({ date: 1 }).session(session);
      const openByOrder = new Map();
      entries.forEach((entry) => {
        const orderId = String(entry.orderId);
        const balance = openByOrder.get(orderId) || { due: 0, orderId: entry.orderId };
        balance.due = money(balance.due + (entry.type === 'CREDIT_SALE' ? entry.amount : -entry.amount));
        openByOrder.set(orderId, balance);
      });
      const allocations = [];
      let remaining = amount;
      const updatedCustomer = await CreditCustomer.findOneAndUpdate(
        { _id: customer._id, restaurantId: rid(req), totalDue: { $gte: amount } },
        { $inc: { totalDue: -amount } }, { new: true, session }
      );
      if (!updatedCustomer) throw Object.assign(new Error('Due changed; please retry.'), { status: 409 });
      let balanceAfter = updatedCustomer.totalDue + amount;
      const records = [];
      for (const balance of openByOrder.values()) {
        if (remaining <= 0) break;
        const order = await Order.findOne({ _id: balance.orderId, restaurantId: rid(req), creditCustomerId: customer._id }).session(session);
        if (!order) continue;
        const orderOutstanding = money(Math.max(0, order.grandTotal - (order.amountPaid - order.amountRefunded)));
        const allocated = money(Math.min(remaining, Math.max(0, balance.due), orderOutstanding));
        if (allocated <= 0) continue;
        order.amountPaid = money(order.amountPaid + allocated);
        order.paymentStatus = paymentStatusFor(order.amountPaid, order.amountRefunded, order.grandTotal);
        await order.save({ session });
        const transactionMethod = { cash: 'Cash', UPI: 'UPI', card: 'Card', bank: 'Other' }[paymentMode];
        await OrderTransaction.create([{ restaurantId: rid(req), orderId: order._id, requestId: `ledger-${crypto.randomUUID()}`, kind: 'Payment', amount: allocated, method: transactionMethod, reference: '', reason: '', performedBy: req.user._id }], { session });
        remaining = money(remaining - allocated);
        balanceAfter = money(balanceAfter - allocated);
        allocations.push({ orderId: order._id, orderNumber: order.orderNumber, amount: allocated });
        records.push({ restaurantId: rid(req), customerId: customer._id, type: 'PAYMENT', amount: allocated, balanceAfter, orderId: order._id, paymentMode, requestKey, note: req.body.note || '', createdBy: req.user._id, createdByRole: req.user.role });
      }
      if (remaining > 0) {
        records.push({ restaurantId: rid(req), customerId: customer._id, type: 'PAYMENT', amount: remaining, balanceAfter: updatedCustomer.totalDue, paymentMode, requestKey, note: req.body.note || '', createdBy: req.user._id, createdByRole: req.user.role });
      }
      if (records.length) await LedgerEntry.create(records, { session });
      return { customer: updatedCustomer, allocations: allocations.map((entry) => ({ orderId: entry.orderId, amount: entry.amount })) };
    });
    result.allocations.forEach(({ orderId }) => publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(orderId), paymentStatus: 'updated' }));
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Unable to record customer payment.' });
  }
};

exports.settleOrder = async (req, res) => {
  const { orderId } = req.body;
  if (!mongoose.isValidObjectId(orderId)) return res.status(400).json({ success: false, message: 'Valid order ID is required.' });
  const received = money(req.body.receivedAmount);
  if (!Number.isFinite(received) || received < 0) return res.status(400).json({ success: false, message: 'Received amount cannot be negative.' });
  const method = String(req.body.paymentMode || 'Cash');
  if (received > 0 && !['Cash', 'UPI', 'Card', 'Other'].includes(method)) return res.status(400).json({ success: false, message: 'Select a valid payment method for the amount received.' });
  const requestId = String(req.get('Idempotency-Key') || '').trim();
  if (requestId.length < 8 || requestId.length > 128) return res.status(400).json({ success: false, message: 'A valid settlement request key is required.' });
  const suppliedPhone = normalizePhone(req.body.customer?.phone);
  const dueRequested = req.body.customerId || req.body.customer?.name || suppliedPhone;
  try {
    const result = await withMongoTransaction(async (session) => {
      if (received > 0) {
        const prior = await OrderTransaction.findOne({ restaurantId: rid(req), requestId }).session(session);
        if (prior) {
          if (String(prior.orderId) !== String(orderId) || prior.kind !== 'Payment' || prior.amount !== received || prior.method !== method) throw Object.assign(new Error('This payment request key was already used.'), { status: 409 });
          const order = await Order.findOne({ _id: orderId, restaurantId: rid(req) }).session(session);
          const customer = order?.creditCustomerId ? await CreditCustomer.findById(order.creditCustomerId).session(session) : null;
          const sale = await LedgerEntry.findOne({ restaurantId: rid(req), orderId, type: 'CREDIT_SALE' }).session(session);
          return { order, customer, due: sale?.amount || 0, replayed: true };
        }
      }
      const order = await Order.findOne({ _id: orderId, restaurantId: rid(req) }).session(session);
      if (!order) throw Object.assign(new Error('Order not found.'), { status: 404 });
      if (order.settlementRequestId === requestId) {
        const customer = order.creditCustomerId ? await CreditCustomer.findById(order.creditCustomerId).session(session) : null;
        const sale = await LedgerEntry.findOne({ restaurantId: rid(req), orderId, type: 'CREDIT_SALE' }).session(session);
        return { order, customer, due: sale?.amount || 0, replayed: true };
      }
      if (order.status === 'Cancelled') throw Object.assign(new Error('Cancelled orders cannot accept settlement.'), { status: 409 });
      if (order.creditSaleRecorded) throw Object.assign(new Error('This order already has a customer due recorded. Use the customer ledger to receive payment.'), { status: 409 });
      const outstanding = money(order.grandTotal - (order.amountPaid - order.amountRefunded));
      if (received > outstanding) throw Object.assign(new Error('Received amount cannot exceed the outstanding bill.'), { status: 400 });
      const due = money(outstanding - received);
      if (due > 0 && !dueRequested) throw Object.assign(new Error('Add or select a customer before assigning the remaining balance as due.'), { status: 400 });
      let customer = null;
      if (req.body.customerId) {
        if (!mongoose.isValidObjectId(req.body.customerId)) throw Object.assign(new Error('Select a valid customer.'), { status: 400 });
        customer = await CreditCustomer.findOne({ _id: req.body.customerId, restaurantId: rid(req), status: 'Active' }).session(session);
        if (!customer) throw Object.assign(new Error('Customer not found or inactive.'), { status: 404 });
      } else if (due > 0 || (req.body.customer?.name && suppliedPhone)) {
        const name = String(req.body.customer?.name || '').trim();
        if (!name || !validNepalPhone(suppliedPhone)) throw Object.assign(new Error('Enter customer name and a valid 10-digit Nepal mobile number.'), { status: 400 });
        customer = await CreditCustomer.findOne({ restaurantId: rid(req), phone: suppliedPhone }).session(session);
        if (customer && customer.name.toLowerCase() !== name.toLowerCase()) throw Object.assign(new Error('This phone number belongs to another saved customer. Select that customer or update the name in the ledger.'), { status: 409 });
        if (!customer) [customer] = await CreditCustomer.create([{ restaurantId: rid(req), name, phone: suppliedPhone }], { session });
      }
      if (due > 0 && customer.creditLimit !== null && customer.creditLimit !== undefined && customer.totalDue + due > customer.creditLimit && !(req.user.role === 'owner' && req.body.allowOverLimit === true)) {
        throw Object.assign(new Error('This due exceeds the customer credit limit.'), { status: 400 });
      }
      if (received > 0) {
        await OrderTransaction.create([{ restaurantId: rid(req), orderId: order._id, requestId, kind: 'Payment', amount: received, method, reference: String(req.body.reference || '').trim(), performedBy: req.user._id }], { session });
        order.amountPaid = money(order.amountPaid + received);
      }
      if (customer) {
        order.customerName = customer.name;
        order.customerPhone = customer.phone;
      }
      if (due > 0) {
        customer.totalDue = money(customer.totalDue + due);
        await customer.save({ session });
        order.creditCustomerId = customer._id;
        order.creditSaleRecorded = true;
        await LedgerEntry.create([{ restaurantId: rid(req), customerId: customer._id, type: 'CREDIT_SALE', amount: due, balanceAfter: customer.totalDue, orderId: order._id, billId: String(order._id), note: `Due from ${order.orderNumber}`, createdBy: req.user._id, createdByRole: req.user.role }], { session });
      }
      order.settlementRequestId = requestId;
      order.paymentStatus = paymentStatusFor(order.amountPaid, order.amountRefunded, order.grandTotal);
      await order.save({ session });
      return { order, customer, due, replayed: false };
    });
    if (!result.replayed) publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(result.order._id), paymentStatus: result.order.paymentStatus });
    res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
  } catch (error) {
    const status = error.status || (error.code === 11000 ? 409 : error.name === 'ValidationError' ? 400 : 500);
    res.status(status).json({ success: false, message: status < 500 ? error.message : 'Unable to settle this order.' });
  }
};

exports.adjust = async (req, res) => {
  if (req.user.role !== 'owner') return res.status(403).json({ success: false, message: 'Only Owner can adjust ledger.' });
  const amount = money(req.body.amount);
  if (!Number.isFinite(amount) || !req.body.reason) return res.status(400).json({ success: false, message: 'Amount and reason are required.' });
  const customer = await CreditCustomer.findOne({ _id: req.params.id, restaurantId: rid(req) });
  if (!customer) return res.status(404).json({ success: false, message: 'Customer not found.' });
  const next = money(customer.totalDue + amount);
  if (next < 0) return res.status(400).json({ success: false, message: 'Adjustment cannot make balance negative.' });
  const updated = await CreditCustomer.findOneAndUpdate({ _id: customer._id, restaurantId: rid(req) }, { $set: { totalDue: next } }, { new: true });
  await LedgerEntry.create({ restaurantId: rid(req), customerId: customer._id, type: 'ADJUSTMENT', amount, balanceAfter: next, note: req.body.reason, createdBy: req.user._id, createdByRole: req.user.role });
  res.json({ success: true, customer: updated });
};

exports.summary = async (req, res) => {
  const customers = await CreditCustomer.find({ restaurantId: rid(req) });
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const month = new Date(start); month.setDate(1);
  const [today, monthCollected] = await Promise.all([
    LedgerEntry.aggregate([{ $match: { restaurantId: rid(req), type: 'PAYMENT', date: { $gte: start } } }, { $group: { _id: null, amount: { $sum: '$amount' } } }]),
    LedgerEntry.aggregate([{ $match: { restaurantId: rid(req), type: 'PAYMENT', date: { $gte: month } } }, { $group: { _id: null, amount: { $sum: '$amount' } } }]),
  ]);
  res.json({ success: true, summary: { totalDue: customers.reduce((s, c) => s + c.totalDue, 0), customersWithDue: customers.filter((c) => c.totalDue > 0).length, collectedToday: today[0]?.amount || 0, collectedThisMonth: monthCollected[0]?.amount || 0 } });
};

exports.creditSale = (req, res) => {
  const orderId = String(req.body.orderId || '');
  req.body = {
    ...req.body,
    receivedAmount: 0,
    paymentMode: 'Cash',
  };
  if (!req.get('Idempotency-Key')) req.headers['idempotency-key'] = `legacy-credit-${orderId}`;
  return exports.settleOrder(req, res);
};

exports.creditRefund = async (req, res) => {
  const { orderId, amount } = req.body;
  if (!mongoose.isValidObjectId(orderId)) return res.status(400).json({ success: false, message: 'Valid order ID is required.' });
  const refundAmount = money(amount);
  if (!Number.isFinite(refundAmount) || refundAmount <= 0) return res.status(400).json({ success: false, message: 'A positive refund amount is required.' });
  const order = await Order.findOne({ _id: orderId, restaurantId: rid(req), creditSaleRecorded: true });
  if (!order) return res.status(404).json({ success: false, message: 'Credit bill not found.' });
  const customer = await CreditCustomer.findOne({ _id: order.creditCustomerId, restaurantId: rid(req) });
  if (!customer) return res.status(404).json({ success: false, message: 'Credit customer not found.' });
  if (refundAmount > customer.totalDue) return res.status(400).json({ success: false, message: 'Refund cannot exceed customer due.' });
  const updated = await CreditCustomer.findOneAndUpdate(
    { _id: customer._id, restaurantId: rid(req), totalDue: { $gte: refundAmount } },
    { $inc: { totalDue: -refundAmount } }, { new: true }
  );
  if (!updated) return res.status(409).json({ success: false, message: 'Due changed; please retry.' });
  await LedgerEntry.create({
    restaurantId: rid(req), customerId: customer._id, type: 'ADJUSTMENT', amount: refundAmount,
    balanceAfter: updated.totalDue, orderId: order._id, billId: '',
    note: req.body.note || 'Credit bill refund', createdBy: req.user._id, createdByRole: req.user.role,
  });
  res.json({ success: true, customer: updated });
};
