const mongoose = require('mongoose');
const CreditCustomer = require('../models/CreditCustomer');
const LedgerEntry = require('../models/LedgerEntry');
const Order = require('../models/Order');
const rid = (req) => req.user.restaurant;
const money = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

exports.createCustomer = async (req, res) => {
  const { name, phone, address = '', creditLimit = null } = req.body;
  if (!name || !phone) return res.status(400).json({ success: false, message: 'Name and phone are required.' });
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
  if (req.query.search) filter.$or = [{ name: { $regex: req.query.search, $options: 'i' } }, { phone: { $regex: req.query.search, $options: 'i' } }];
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
    LedgerEntry.find(filter).sort({ date: -1 }).skip((page - 1) * limit).limit(limit),
    LedgerEntry.countDocuments(filter),
  ]);
  res.json({ success: true, customer, history, page, limit, total });
};

exports.updateCustomer = async (req, res) => {
  const customer = await CreditCustomer.findOne({ _id: req.params.id, restaurantId: rid(req) });
  if (!customer) return res.status(404).json({ success: false, message: 'Customer not found.' });
  ['name', 'phone', 'address', 'creditLimit', 'status'].forEach((key) => { if (req.body[key] !== undefined) customer[key] = req.body[key]; });
  await customer.save();
  res.json({ success: true, customer });
};

exports.payment = async (req, res) => {
  const amount = money(req.body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ success: false, message: 'A positive payment amount is required.' });
  const customer = await CreditCustomer.findOne({ _id: req.params.id, restaurantId: rid(req) });
  if (!customer) return res.status(404).json({ success: false, message: 'Customer not found.' });
  if (amount > customer.totalDue) return res.status(400).json({ success: false, message: 'Payment cannot exceed the due amount.' });
  const updated = await CreditCustomer.findOneAndUpdate(
    { _id: customer._id, restaurantId: rid(req), totalDue: { $gte: amount } },
    { $inc: { totalDue: -amount } }, { new: true }
  );
  if (!updated) return res.status(409).json({ success: false, message: 'Due changed; please retry.' });
  await LedgerEntry.create({
    restaurantId: rid(req), customerId: customer._id, type: 'PAYMENT', amount,
    balanceAfter: updated.totalDue, paymentMode: req.body.paymentMode || 'cash',
    note: req.body.note || '', createdBy: req.user._id, createdByRole: req.user.role,
  });
  res.json({ success: true, customer: updated });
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

exports.creditSale = async (req, res) => {
  const { customerId, orderId, amount, allowOverLimit = false } = req.body;
  if (!mongoose.isValidObjectId(customerId) || !mongoose.isValidObjectId(orderId)) {
    return res.status(400).json({ success: false, message: 'Valid customer and order IDs are required.' });
  }
  const saleAmount = money(amount);
  if (!Number.isFinite(saleAmount) || saleAmount <= 0) return res.status(400).json({ success: false, message: 'A positive credit amount is required.' });
  const customer = await CreditCustomer.findOne({ _id: customerId, restaurantId: rid(req) });
  if (!customer) return res.status(404).json({ success: false, message: 'Credit customer not found.' });
  const order = await Order.findOne({ _id: orderId, restaurantId: rid(req) });
  if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });
  if (order.creditSaleRecorded) return res.status(200).json({ success: true, replayed: true, customer, order });
  if (customer.creditLimit !== null && customer.creditLimit !== undefined && customer.totalDue + saleAmount > customer.creditLimit && !(allowOverLimit && req.user.role === 'owner')) {
    return res.status(400).json({ success: false, message: 'Credit sale exceeds the customer credit limit.' });
  }
  const billId = String(order._id);
  try {
    const existing = await LedgerEntry.findOne({ restaurantId: rid(req), billId });
    if (existing) return res.json({ success: true, replayed: true, customer, order });
    const updated = await CreditCustomer.findOneAndUpdate(
      { _id: customer._id, restaurantId: rid(req) },
      { $inc: { totalDue: saleAmount } },
      { new: true }
    );
    await LedgerEntry.create({
      restaurantId: rid(req), customerId: customer._id, type: 'CREDIT_SALE', amount: saleAmount,
      balanceAfter: updated.totalDue, orderId: order._id, billId,
      note: req.body.note || '', createdBy: req.user._id, createdByRole: req.user.role,
    });
    order.creditCustomerId = customer._id;
    order.creditSaleRecorded = true;
    await order.save();
    res.status(201).json({ success: true, customer: updated, order });
  } catch (error) {
    if (error.code === 11000) return res.json({ success: true, replayed: true, customer, order });
    throw error;
  }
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
