const mongoose = require('mongoose');
const Counter = require('../models/Counter');
const KitchenTicket = require('../models/KitchenTicket');
const Menu = require('../models/Menu');
const Order = require('../models/Order');
const OrderTransaction = require('../models/OrderTransaction');
const Restaurant = require('../models/Restaurant');
const Table = require('../models/Table');
const User = require('../models/User');
const Staff = require('../models/Staff');
const CreditCustomer = require('../models/CreditCustomer');
const LedgerEntry = require('../models/LedgerEntry');
const withMongoTransaction = require('../utils/withMongoTransaction');
const { publishRestaurantEvent } = require('../utils/realtime');

const ORDER_STATUSES = ['Pending', 'Confirmed', 'Preparing', 'Ready', 'Picked Up', 'Served', 'Completed', 'Cancelled'];
const PAYMENT_STATUSES = ['Unpaid', 'Partial', 'Paid', 'Refunded'];
const PAYMENT_METHODS = ['Cash', 'UPI', 'Card', 'Other'];
const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const isValidId = (id) => mongoose.isValidObjectId(id);
const makeError = (status, message, code) => Object.assign(new Error(message), { status, apiCode: code });
const idOf = (value) => String(value?._id || value);
const discountAllowed = (user) => (
  user.role === 'owner' ||
  (user.role === 'manager' && (user.orderPermissions?.canApplyDiscount === true || user.canApplyDiscount === true))
);

const sendError = (res, error, fallback = 'Unable to process order request.') => {
  let status = error.status || error.statusCode || 500;
  let message = status < 500 ? error.message : fallback;
  let code = error.apiCode || 'ORDER_ERROR';

  if (error.code === 11000) {
    status = 409;
    message = 'A duplicate order or request was detected.';
    code = 'DUPLICATE_REQUEST';
  } else if (error.name === 'ValidationError') {
    status = 400;
    message = Object.values(error.errors).map((entry) => entry.message).join(', ');
    code = 'VALIDATION_ERROR';
  } else if (error.name === 'CastError') {
    status = 400;
    message = 'Invalid identifier.';
    code = 'INVALID_ID';
  }

  return res.status(status).json({ success: false, code, message });
};

const requireOrderId = (id) => {
  if (!isValidId(id)) throw makeError(400, 'Invalid order ID.', 'INVALID_ORDER_ID');
};

const getOrder = async (id, restaurantId, session) => {
  requireOrderId(id);
  const query = Order.findOne({ _id: id, restaurantId });
  return session ? query.session(session) : query;
};

const normalizeItems = async (items, restaurantId, session) => {
  if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
    throw makeError(400, 'Provide between 1 and 100 order items.', 'INVALID_ITEMS');
  }

  const itemIds = [];
  const quantities = new Map();
  for (const item of items) {
    if (!item || !isValidId(item.menuItemId)) {
      throw makeError(400, 'Each item must include a valid menuItemId.', 'INVALID_MENU_ITEM');
    }

    const menuItemId = String(item.menuItemId);
    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
      throw makeError(400, 'Item quantity must be a whole number between 1 and 1000.', 'INVALID_QUANTITY');
    }
    if (quantities.has(menuItemId)) {
      throw makeError(400, 'An order cannot contain the same menu item more than once.', 'DUPLICATE_ITEM');
    }
    if (item.note !== undefined && typeof item.note !== 'string') {
      throw makeError(400, 'Item notes must be text.', 'INVALID_NOTE');
    }

    itemIds.push(menuItemId);
    quantities.set(menuItemId, { quantity, note: (item.note || '').trim() });
  }

  const menuItems = await Menu.find({
    _id: { $in: itemIds },
    restaurantId,
    status: 'active',
  }).session(session);
  if (menuItems.length !== itemIds.length) {
    throw makeError(400, 'One or more menu items are unavailable for this restaurant.', 'MENU_ITEM_UNAVAILABLE');
  }

  const menuById = new Map(menuItems.map((item) => [idOf(item), item]));
  return itemIds.map((menuItemId) => {
    const menuItem = menuById.get(menuItemId);
    const { quantity, note } = quantities.get(menuItemId);
    const unitPrice = roundMoney(Number(menuItem.price));
    return {
      menuItemId: menuItem._id,
      name: menuItem.name,
      category: menuItem.cat || '',
      quantity,
      unitPrice,
      lineSubtotal: roundMoney(unitPrice * quantity),
      note,
    };
  });
};

const normalizeDiscount = (discount = { type: 'none', value: 0 }) => {
  if (!discount || typeof discount !== 'object') {
    throw makeError(400, 'Discount must include a type and value.', 'INVALID_DISCOUNT');
  }

  const type = discount.type || 'none';
  const value = Number(discount.value ?? 0);
  if (!['none', 'flat', 'percentage'].includes(type) || !Number.isFinite(value) || value < 0) {
    throw makeError(400, 'Discount type or value is invalid.', 'INVALID_DISCOUNT');
  }
  if (type === 'percentage' && value > 100) {
    throw makeError(400, 'Percentage discount cannot exceed 100%.', 'INVALID_DISCOUNT');
  }
  if (type === 'none' && value !== 0) {
    throw makeError(400, 'A no-discount order must use a zero discount value.', 'INVALID_DISCOUNT');
  }
  return { type, value: roundMoney(value) };
};

const calculateTotals = (items, discount, taxRate) => {
  const subtotal = roundMoney(items.reduce((total, item) => total + item.lineSubtotal, 0));
  const normalizedDiscount = normalizeDiscount(discount);
  const discountAmount = normalizedDiscount.type === 'flat'
    ? normalizedDiscount.value
    : normalizedDiscount.type === 'percentage'
      ? roundMoney(subtotal * normalizedDiscount.value / 100)
      : 0;

  if (discountAmount > subtotal) {
    throw makeError(400, 'Discount cannot exceed the order subtotal.', 'INVALID_DISCOUNT');
  }

  const taxableAmount = roundMoney(subtotal - discountAmount);
  const taxAmount = roundMoney(taxableAmount * taxRate / 100);
  return {
    subtotal,
    discountType: normalizedDiscount.type,
    discountValue: normalizedDiscount.value,
    discountAmount,
    taxRate,
    taxAmount,
    grandTotal: roundMoney(taxableAmount + taxAmount),
  };
};

const validateDiscountPermission = (user, discount) => {
  const normalized = normalizeDiscount(discount);
  if (normalized.value > 0 && !discountAllowed(user)) {
    throw makeError(403, 'Only the owner or an authorized manager can apply order discounts.', 'DISCOUNT_NOT_ALLOWED');
  }
  return normalized;
};

const paymentStatusFor = (amountPaid, amountRefunded, grandTotal) => {
  if (grandTotal === 0 && amountRefunded === 0) return 'Paid';
  const netPaid = roundMoney(amountPaid - amountRefunded);
  if (amountRefunded > 0 && netPaid <= 0) return 'Refunded';
  if (netPaid <= 0) return 'Unpaid';
  if (netPaid + 0.001 < grandTotal) return 'Partial';
  return 'Paid';
};

const parseDateFilter = (value, endOfDay = false) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw makeError(400, 'Date filter is invalid.', 'INVALID_DATE');
  }
  if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(value)) date.setHours(23, 59, 59, 999);
  return date;
};

const releaseTableWhenNoOpenOrders = async (order, session) => {
  if (!order.tableId) return;
  const openOrders = await Order.countDocuments({
    restaurantId: order.restaurantId,
    tableId: order.tableId,
    status: { $nin: ['Completed', 'Cancelled'] },
  }).session(session);
  if (openOrders === 0) {
    await Table.updateOne(
      { _id: order.tableId, restaurantId: order.restaurantId, status: 'occupied' },
      { $set: { status: 'available' } },
      { session }
    );
  }
};

const appendOrderStatus = (order, nextStatus, user, note = '') => {
  const previous = order.status;
  order.status = nextStatus;
  order.statusHistory.push({ from: previous, to: nextStatus, by: user._id, note });
};

exports.getTaxSettings = async (req, res) => {
  try {
    const restaurant = await Restaurant.findById(req.user.restaurant).select('_id taxRate');
    if (!restaurant) return res.status(404).json({ success: false, code: 'RESTAURANT_NOT_FOUND', message: 'Restaurant not found.' });
    return res.json({ success: true, taxRate: restaurant.taxRate });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.updateTaxSettings = async (req, res) => {
  const taxRate = Number(req.body?.taxRate);
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
    return res.status(400).json({ success: false, code: 'INVALID_TAX_RATE', message: 'VAT rate must be between 0 and 100.' });
  }

  try {
    const restaurant = await Restaurant.findByIdAndUpdate(
      req.user.restaurant,
      { $set: { taxRate: roundMoney(taxRate) } },
      { new: true, runValidators: true }
    ).select('_id taxRate');
    if (!restaurant) return res.status(404).json({ success: false, code: 'RESTAURANT_NOT_FOUND', message: 'Restaurant not found.' });
    return res.json({ success: true, taxRate: restaurant.taxRate });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.getDiscountManagers = async (req, res) => {
  try {
    const [userManagers, staffManagers] = await Promise.all([
      User.find({ restaurant: req.user.restaurant, role: 'manager' }).select('_id name username orderPermissions'),
      Staff.find({ restaurantId: req.user.restaurant, role: 'manager' }).select('_id fullName loginId phone canApplyDiscount'),
    ]);
    const managers = [
      ...userManagers.map((manager) => ({
        id: manager._id, accountType: 'user', name: manager.name, username: manager.username,
        canApplyDiscount: manager.orderPermissions?.canApplyDiscount === true,
      })),
      ...staffManagers.map((manager) => ({
        id: manager._id, accountType: 'staff', name: manager.fullName,
        username: manager.loginId || manager.phone, canApplyDiscount: manager.canApplyDiscount === true,
      })),
    ];
    return res.json({
      success: true,
      managers,
    });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.setManagerDiscountPermission = async (req, res) => {
  if (!isValidId(req.params.managerId)) {
    return res.status(400).json({ success: false, code: 'INVALID_USER_ID', message: 'Invalid manager ID.' });
  }
  if (typeof req.body?.canApplyDiscount !== 'boolean') {
    return res.status(400).json({ success: false, code: 'INVALID_PERMISSION', message: 'canApplyDiscount must be true or false.' });
  }

  try {
    const accountType = req.body?.accountType === 'staff' ? 'staff' : 'user';
    const manager = accountType === 'staff'
      ? await Staff.findOneAndUpdate(
        { _id: req.params.managerId, restaurantId: req.user.restaurant, role: 'manager' },
        { $set: { canApplyDiscount: req.body.canApplyDiscount } },
        { new: true, runValidators: true }
      ).select('_id fullName loginId phone canApplyDiscount')
      : await User.findOneAndUpdate(
        { _id: req.params.managerId, restaurant: req.user.restaurant, role: 'manager' },
        { $set: { 'orderPermissions.canApplyDiscount': req.body.canApplyDiscount } },
        { new: true, runValidators: true }
      ).select('_id name username orderPermissions');
    if (!manager) return res.status(404).json({ success: false, code: 'MANAGER_NOT_FOUND', message: 'Manager not found for this restaurant.' });
    return res.json({
      success: true,
      manager: {
        id: manager._id,
        accountType,
        name: manager.name || manager.fullName,
        username: manager.username || manager.loginId || manager.phone,
        canApplyDiscount: accountType === 'staff' ? manager.canApplyDiscount === true : manager.orderPermissions?.canApplyDiscount === true,
      },
    });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.createOrder = async (req, res) => {
  let discount;
  try {
    discount = validateDiscountPermission(req.user, req.body?.discount);
    const order = await withMongoTransaction(async (session) => {
      const restaurant = await Restaurant.findById(req.user.restaurant).session(session);
      if (!restaurant) throw makeError(404, 'Restaurant not found.', 'RESTAURANT_NOT_FOUND');

      const orderType = req.body?.orderType;
      if (!['dine-in', 'takeaway'].includes(orderType)) {
        throw makeError(400, 'orderType must be dine-in or takeaway.', 'INVALID_ORDER_TYPE');
      }

      let table = null;
      if (orderType === 'dine-in') {
        if (!isValidId(req.body?.tableId)) {
          throw makeError(400, 'A valid tableId is required for dine-in orders.', 'INVALID_TABLE');
        }
        table = await Table.findOne({
          _id: req.body.tableId,
          restaurantId: req.user.restaurant,
        }).session(session);
        if (!table) throw makeError(404, 'Table not found for this restaurant.', 'TABLE_NOT_FOUND');
        if (table.status === 'cleaning') throw makeError(409, 'This table is being cleaned.', 'TABLE_UNAVAILABLE');
      } else if (req.body?.tableId) {
        throw makeError(400, 'Takeaway orders cannot be linked to a table.', 'TABLE_NOT_ALLOWED');
      }

      const items = await normalizeItems(req.body?.items, req.user.restaurant, session);
      const totals = calculateTotals(items, discount, Number(restaurant.taxRate ?? 13));
      const orderNumber = await Counter.nextCode(`order:${req.user.restaurant}`, 'ORD', session);
      const createdBy = req.user._id;
      const orderData = {
        restaurantId: req.user.restaurant,
        orderNumber,
        orderType,
        tableId: table?._id || null,
        tableNumber: table?.tableNumber || '',
        tableName: table?.tableName || '',
        customerName: String(req.body?.customerName || '').trim(),
        customerPhone: String(req.body?.customerPhone || '').trim(),
        items,
        ...totals,
        status: 'Pending',
        paymentStatus: totals.grandTotal === 0 ? 'Paid' : 'Unpaid',
        amountPaid: 0,
        amountRefunded: 0,
        createdBy,
        statusHistory: [{ from: null, to: 'Pending', by: createdBy }],
      };
      const [createdOrder] = await Order.create([orderData], { session });

      if (table) {
        await Table.updateOne(
          { _id: table._id, restaurantId: req.user.restaurant },
          { $set: { status: 'occupied' } },
          { session }
        );
      }
      return createdOrder;
    });

    publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(order._id) });
    return res.status(201).json({ success: true, order });
  } catch (error) {
    return sendError(res, error, 'Unable to create order.');
  }
};

exports.listOrders = async (req, res) => {
  try {
    const { status, paymentStatus, orderType, tableId, from, to, search } = req.query;
    const filter = { restaurantId: req.user.restaurant };

    if (status) {
      if (!ORDER_STATUSES.includes(status)) throw makeError(400, 'Order status filter is invalid.', 'INVALID_STATUS');
      filter.status = status;
    } else if (req.query.active && !from && !to && !search) {
      filter.status = String(req.query.active).toLowerCase() === 'payments'
        ? { $nin: ['Cancelled', 'Completed'] }
        : { $in: ['Pending', 'Confirmed', 'Preparing', 'Ready', 'Picked Up', 'Served'] };
    }
    if (paymentStatus) {
      const paymentStatuses = String(paymentStatus).split(',').map((value) => value.trim()).filter(Boolean);
      if (paymentStatuses.some((value) => !PAYMENT_STATUSES.includes(value))) throw makeError(400, 'Payment status filter is invalid.', 'INVALID_PAYMENT_STATUS');
      filter.paymentStatus = paymentStatuses.length === 1 ? paymentStatuses[0] : { $in: paymentStatuses };
    }
    if (orderType) {
      if (!['dine-in', 'takeaway'].includes(orderType)) throw makeError(400, 'Order type filter is invalid.', 'INVALID_ORDER_TYPE');
      filter.orderType = orderType;
    }
    if (tableId) {
      if (!isValidId(tableId)) throw makeError(400, 'Table ID filter is invalid.', 'INVALID_TABLE');
      filter.tableId = tableId;
    }

    const fromDate = parseDateFilter(from);
    const toDate = parseDateFilter(to, true);
    if (fromDate || toDate) {
      filter.createdAt = {};
      if (fromDate) filter.createdAt.$gte = fromDate;
      if (toDate) filter.createdAt.$lte = toDate;
      if (fromDate && toDate && fromDate > toDate) throw makeError(400, 'from must be earlier than to.', 'INVALID_DATE_RANGE');
    }
    if (search) {
      const safeSearch = String(search).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { orderNumber: { $regex: safeSearch, $options: 'i' } },
        { customerName: { $regex: safeSearch, $options: 'i' } },
        { tableNumber: { $regex: safeSearch, $options: 'i' } },
      ];
    }

    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      Order.countDocuments(filter),
    ]);
    return res.json({ success: true, page, limit, total, orders });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.getOrderById = async (req, res) => {
  try {
    const order = await getOrder(req.params.id, req.user.restaurant);
    if (!order) return res.status(404).json({ success: false, code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    const transactions = await OrderTransaction.find({
      restaurantId: req.user.restaurant,
      orderId: order._id,
    }).sort({ createdAt: 1 });
    return res.json({ success: true, order, transactions });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.updateOrder = async (req, res) => {
  try {
    const order = await withMongoTransaction(async (session) => {
      const current = await getOrder(req.params.id, req.user.restaurant, session);
      if (!current) throw makeError(404, 'Order not found.', 'ORDER_NOT_FOUND');
      if (current.status !== 'Pending') throw makeError(409, 'Only pending orders can be edited.', 'ORDER_NOT_EDITABLE');

      const pricingChanged = req.body?.items !== undefined || req.body?.discount !== undefined;
      const items = req.body?.items === undefined
        ? current.items.map((item) => ({
            menuItemId: item.menuItemId,
            quantity: item.quantity,
            note: item.note,
          }))
        : req.body.items;
      const normalizedItems = await normalizeItems(items, req.user.restaurant, session);
      const discount = req.body?.discount === undefined
        ? { type: current.discountType, value: current.discountValue }
        : req.body.discount;
      if (pricingChanged) validateDiscountPermission(req.user, discount);
      const totals = calculateTotals(normalizedItems, discount, current.taxRate);

      current.items = normalizedItems;
      Object.assign(current, totals);
      current.paymentStatus = totals.grandTotal === 0 ? 'Paid' : 'Unpaid';
      if (req.body?.customerName !== undefined) current.customerName = String(req.body.customerName).trim();
      if (req.body?.customerPhone !== undefined) current.customerPhone = String(req.body.customerPhone).trim();
      await current.save({ session });
      return current;
    });
    publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(order._id) });
    return res.json({ success: true, order });
  } catch (error) {
    return sendError(res, error, 'Unable to update order.');
  }
};

exports.confirmOrder = async (req, res) => {
  try {
    const result = await withMongoTransaction(async (session) => {
      const order = await getOrder(req.params.id, req.user.restaurant, session);
      if (!order) throw makeError(404, 'Order not found.', 'ORDER_NOT_FOUND');

      const existingTicket = await KitchenTicket.findOne({
        restaurantId: req.user.restaurant,
        orderId: order._id,
        revision: 1,
      }).session(session);
      if (order.status === 'Confirmed' && existingTicket) return { order, ticket: existingTicket, replayed: true };
      if (order.status !== 'Pending') throw makeError(409, 'Only pending orders can be confirmed.', 'ORDER_NOT_CONFIRMABLE');

      const ticketNumber = await Counter.nextCode(`kot:${req.user.restaurant}`, 'KOT', session);
      const [ticket] = await KitchenTicket.create([{
        restaurantId: req.user.restaurant,
        orderId: order._id,
        orderNumber: order.orderNumber,
        ticketNumber,
        revision: 1,
        status: 'Pending',
        items: order.items.map(({ menuItemId, name, quantity, note }) => ({ menuItemId, name, quantity, note })),
        createdBy: req.user._id,
        statusHistory: [{ from: null, to: 'Pending', by: req.user._id }],
      }], { session });

      appendOrderStatus(order, 'Confirmed', req.user);
      order.confirmedAt = new Date();
      await order.save({ session });
      return { order, ticket, replayed: false };
    });

    if (!result.replayed) publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(result.order._id), ticketId: String(result.ticket._id), status: result.order.status });
    return res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
  } catch (error) {
    return sendError(res, error, 'Unable to confirm order or create KOT.');
  }
};

exports.updateOrderStatus = async (req, res) => {
  const { status, reason = '' } = req.body || {};
  if (!ORDER_STATUSES.includes(status)) {
    return res.status(400).json({ success: false, code: 'INVALID_STATUS', message: 'Order status is invalid.' });
  }
  if (typeof reason !== 'string' || reason.length > 500) {
    return res.status(400).json({ success: false, code: 'INVALID_REASON', message: 'Status reason must be text up to 500 characters.' });
  }
  if (['Confirmed', 'Preparing', 'Ready'].includes(status)) {
    return res.status(400).json({ success: false, code: 'USE_KOT_STATUS', message: 'Confirm orders or update kitchen progress through the KOT endpoints.' });
  }

  try {
    const result = await withMongoTransaction(async (session) => {
      const order = await getOrder(req.params.id, req.user.restaurant, session);
      if (!order) throw makeError(404, 'Order not found.', 'ORDER_NOT_FOUND');
      const role = req.user.role;

      if (status === 'Cancelled') {
        const privileged = ['owner', 'manager'].includes(role);
        const creatorCancel = ['waiter', 'cashier'].includes(role) &&
          order.status === 'Pending' &&
          idOf(order.createdBy) === idOf(req.user._id);
        if (!privileged && !creatorCancel) throw makeError(403, 'You cannot cancel this order.', 'CANCEL_NOT_ALLOWED');
        if (['Served', 'Completed', 'Cancelled'].includes(order.status)) {
          throw makeError(409, 'Served or closed orders cannot be cancelled.', 'ORDER_NOT_CANCELLABLE');
        }
        order.cancelReason = reason.trim();
        order.items.forEach((item) => { if (!['Served', 'Cancelled'].includes(item.status)) item.status = 'Cancelled'; });
        appendOrderStatus(order, 'Cancelled', req.user, order.cancelReason);
        const tickets = await KitchenTicket.find(
          { restaurantId: req.user.restaurant, orderId: order._id, status: { $in: ['Pending', 'Preparing', 'Ready'] } },
        ).session(session);
        for (const ticket of tickets) {
          const previousTicketStatus = ticket.status;
          ticket.status = 'Cancelled';
          ticket.items.forEach((item) => { if (item.status !== 'Served') item.status = 'Cancelled'; });
          ticket.statusHistory.push({
            from: previousTicketStatus,
            to: 'Cancelled',
            by: req.user._id,
            note: order.cancelReason,
          });
          await ticket.save({ session });
        }
        await order.save({ session });
        await releaseTableWhenNoOpenOrders(order, session);
        return order;
      }

      if (status === 'Served') {
        if (!['owner', 'manager', 'waiter'].includes(role) || order.status !== 'Ready') {
          throw makeError(403, 'Only a waiter, manager or owner can mark a ready order served.', 'STATUS_NOT_ALLOWED');
        }
        if (order.items.some((item) => !['Ready', 'Served', 'Cancelled'].includes(item.status || 'Ready'))) {
          throw makeError(409, 'Every active item must be ready before the order can be served.', 'ITEMS_NOT_READY');
        }
      } else if (status === 'Completed') {
        if (!['owner', 'manager', 'cashier'].includes(role)) {
          throw makeError(403, 'Only a cashier, manager or owner can complete an order.', 'STATUS_NOT_ALLOWED');
        }
        if (order.status !== 'Served' || order.paymentStatus !== 'Paid') {
          throw makeError(409, 'An order must be served and fully paid before completion.', 'ORDER_NOT_COMPLETE');
        }
      } else {
        throw makeError(400, 'This status must be changed through the confirmation or KOT workflow.', 'INVALID_STATUS_TRANSITION');
      }

      appendOrderStatus(order, status, req.user, reason);
      if (status === 'Served') {
        order.items.forEach((item) => { if (item.status !== 'Cancelled') item.status = 'Served'; });
        const readyTickets = await KitchenTicket.find({
          restaurantId: req.user.restaurant,
          orderId: order._id,
          status: 'Ready',
        }).session(session);
        for (const ticket of readyTickets) {
          ticket.status = 'Served';
          ticket.statusHistory.push({ from: 'Ready', to: 'Served', by: req.user._id, note: reason });
          await ticket.save({ session });
        }
      }
      await order.save({ session });
      if (status === 'Completed') await releaseTableWhenNoOpenOrders(order, session);
      return order;
    });
    publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(result._id), status: result.status });
    return res.json({ success: true, order: result });
  } catch (error) {
    return sendError(res, error, 'Unable to update order status.');
  }
};

exports.updateOrderItemStatus = async (req, res) => {
  const { status, note = '' } = req.body || {};
  const itemStatuses = ['Pending', 'Preparing', 'Ready', 'Picked Up', 'Served', 'Cancelled'];
  if (!itemStatuses.includes(status)) return res.status(400).json({ success: false, code: 'INVALID_STATUS', message: 'Item status is invalid.' });
  if (typeof note !== 'string' || note.length > 500) return res.status(400).json({ success: false, code: 'INVALID_NOTE', message: 'Status note must be text up to 500 characters.' });
  try {
    const order = await withMongoTransaction(async (session) => {
      const current = await getOrder(req.params.id, req.user.restaurant, session);
      if (!current) throw makeError(404, 'Order not found.', 'ORDER_NOT_FOUND');
      const item = current.items.find((entry) => idOf(entry) === req.params.itemId);
      if (!item) throw makeError(404, 'Order item not found.', 'ORDER_ITEM_NOT_FOUND');
      const role = req.user.role;
      if (['Preparing', 'Ready'].includes(status) && !['kitchen', 'owner', 'manager'].includes(role)) throw makeError(403, 'Kitchen staff or management can update preparation status.', 'ITEM_STATUS_NOT_ALLOWED');
      if (['Picked Up', 'Served'].includes(status) && !['waiter', 'owner', 'manager'].includes(role)) throw makeError(403, 'Waiters or management can update service status.', 'ITEM_STATUS_NOT_ALLOWED');
      const previous = (item.status === 'Pending' && ['Preparing', 'Ready', 'Picked Up', 'Served'].includes(current.status))
        ? current.status : (item.status || (current.status === 'Ready' ? 'Ready' : 'Pending'));
      const allowed = { Pending: ['Preparing', 'Cancelled'], Preparing: ['Ready', 'Cancelled'], Ready: ['Picked Up', 'Served'], 'Picked Up': ['Served'], Served: [], Cancelled: [] };
      if (!allowed[previous]?.includes(status)) throw makeError(409, 'This item status transition is not allowed.', 'INVALID_ITEM_TRANSITION');
      const ticket = await KitchenTicket.findOne({ restaurantId: req.user.restaurant, orderId: current._id, status: { $in: ['Pending', 'Preparing', 'Ready'] } }).session(session);
      if (ticket) {
        const ticketItem = ticket.items.find((entry) => idOf(entry.menuItemId) === idOf(item.menuItemId));
        if (ticketItem) ticketItem.status = status;
        const states = ticket.items.map((entry) => entry.status || ticket.status);
        ticket.status = states.every((state) => ['Served', 'Cancelled'].includes(state)) ? 'Served'
          : states.every((state) => ['Ready', 'Picked Up', 'Served', 'Cancelled'].includes(state)) ? 'Ready'
            : states.some((state) => ['Preparing', 'Ready', 'Picked Up', 'Served'].includes(state)) ? 'Preparing' : 'Pending';
        await ticket.save({ session });
      }
      item.status = status;
      const states = current.items.map((entry) => entry.status || 'Pending').filter((state) => state !== 'Cancelled');
      const next = states.length && states.every((state) => state === 'Served') ? 'Served'
        : states.some((state) => state === 'Preparing') ? 'Preparing'
          : states.some((state) => state === 'Pending') ? (current.status === 'Pending' ? 'Pending' : 'Confirmed')
            : states.some((state) => state === 'Ready') ? 'Ready'
              : states.some((state) => state === 'Picked Up') ? 'Picked Up' : current.status;
      if (next !== current.status) {
        current.statusHistory.push({ from: current.status, to: next, by: req.user._id, note });
        current.status = next;
      }
      await current.save({ session });
      return current;
    });
    publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(order._id), status: order.status });
    return res.json({ success: true, order });
  } catch (error) { return sendError(res, error, 'Unable to update order item status.'); }
};

exports.requestBill = async (req, res) => {
  try {
    const order = await getOrder(req.params.id, req.user.restaurant);
    if (!order) return res.status(404).json({ success: false, code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    if (['Cancelled', 'Completed'].includes(order.status) || order.paymentStatus === 'Paid') {
      return res.status(409).json({ success: false, code: 'BILL_NOT_REQUESTABLE', message: 'This order cannot receive a bill request.' });
    }
    if (!order.billRequestedAt) {
      order.billRequestedAt = new Date();
      await order.save();
      publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(order._id), billRequested: true });
    }
    return res.json({ success: true, order });
  } catch (error) { return sendError(res, error, 'Unable to request bill.'); }
};

const sameTransaction = (existing, orderId, kind, amount, method, reference, reason) => (
  idOf(existing.orderId) === idOf(orderId) &&
  existing.kind === kind &&
  existing.amount === amount &&
  existing.method === method &&
  existing.reference === reference &&
  existing.reason === reason
);

const applyTransaction = async ({ req, kind }) => {
  const requestId = String(req.get('Idempotency-Key') || '').trim();
  if (requestId.length < 8 || requestId.length > 128) {
    throw makeError(400, 'Provide an Idempotency-Key between 8 and 128 characters.', 'IDEMPOTENCY_KEY_REQUIRED');
  }

  const amount = roundMoney(Number(req.body?.amount));
  const method = req.body?.method;
  const reason = req.body?.reason;
  const reference = (req.body?.reference || '').trim();
  if (!Number.isFinite(amount) || amount <= 0) throw makeError(400, 'Transaction amount must be greater than zero.', 'INVALID_AMOUNT');
  if (!PAYMENT_METHODS.includes(method)) throw makeError(400, 'Payment method must be Cash, UPI, Card or Other.', 'INVALID_PAYMENT_METHOD');
  if (req.body?.reference !== undefined && typeof req.body.reference !== 'string') throw makeError(400, 'Reference must be text.', 'INVALID_REFERENCE');
  if (kind === 'Refund' && (typeof reason !== 'string' || !reason.trim() || reason.length > 500)) {
    throw makeError(400, 'A refund reason of up to 500 characters is required.', 'INVALID_REFUND_REASON');
  }

  const result = await withMongoTransaction(async (session) => {
    const existing = await OrderTransaction.findOne({
      restaurantId: req.user.restaurant,
      requestId,
    }).session(session);
    if (existing) {
      if (!sameTransaction(existing, req.params.id, kind, amount, method, reference, kind === 'Refund' ? reason.trim() : '')) {
        throw makeError(409, 'Idempotency-Key was already used for a different transaction.', 'IDEMPOTENCY_CONFLICT');
      }
      const existingOrder = await getOrder(req.params.id, req.user.restaurant, session);
      return { transaction: existing, order: existingOrder, replayed: true };
    }

    const order = await getOrder(req.params.id, req.user.restaurant, session);
    if (!order) throw makeError(404, 'Order not found.', 'ORDER_NOT_FOUND');
    if (kind === 'Payment' && order.status === 'Cancelled') {
      throw makeError(409, 'Cancelled orders cannot accept payments.', 'ORDER_CANCELLED');
    }
    if (kind === 'Payment' && order.creditSaleRecorded) {
      throw makeError(409, 'This balance is assigned to the customer ledger. Receive payment from the Ledger module.', 'CREDIT_DUE_IN_LEDGER');
    }

    if (kind === 'Payment') {
      if (order.paymentStatus === 'Refunded') throw makeError(409, 'A fully refunded order cannot accept new payments.', 'ORDER_REFUNDED');
      const outstanding = roundMoney(order.grandTotal - (order.amountPaid - order.amountRefunded));
      if (amount > outstanding) throw makeError(400, 'Payment cannot exceed the outstanding order balance.', 'AMOUNT_EXCEEDS_BALANCE');
    } else {
      const refundable = roundMoney(order.amountPaid - order.amountRefunded);
      if (refundable <= 0 || amount > refundable) {
        throw makeError(400, 'Refund cannot exceed the amount paid and not yet refunded.', 'AMOUNT_EXCEEDS_REFUNDABLE');
      }
    }

    const [transaction] = await OrderTransaction.create([{
      restaurantId: req.user.restaurant,
      orderId: order._id,
      requestId,
      kind,
      amount,
      method,
      reference,
      reason: kind === 'Refund' ? reason.trim() : '',
      performedBy: req.user._id,
    }], { session });

    if (kind === 'Payment') order.amountPaid = roundMoney(order.amountPaid + amount);
    else order.amountRefunded = roundMoney(order.amountRefunded + amount);
    order.paymentStatus = paymentStatusFor(order.amountPaid, order.amountRefunded, order.grandTotal);
    await order.save({ session });
    if (kind === 'Refund' && order.creditSaleRecorded && order.creditCustomerId) {
      const customer = await CreditCustomer.findOne({
        _id: order.creditCustomerId,
        restaurantId: req.user.restaurant,
        totalDue: { $gte: amount },
      }).session(session);
      if (!customer) throw makeError(409, 'Credit customer due cannot cover this refund.', 'CREDIT_REFUND_EXCEEDS_DUE');
      customer.totalDue = roundMoney(customer.totalDue - amount);
      await customer.save({ session });
      await LedgerEntry.create([{
        restaurantId: req.user.restaurant,
        customerId: customer._id,
        type: 'ADJUSTMENT',
        amount,
        balanceAfter: customer.totalDue,
        orderId: order._id,
        billId: '',
        note: `Refund for ${order.orderNumber}`,
        createdBy: req.user._id,
        createdByRole: req.user.role,
      }], { session });
    }
    return { transaction, order, replayed: false };
  });

  return result;
};

exports.recordPayment = async (req, res) => {
  try {
    const result = await applyTransaction({ req, kind: 'Payment' });
    if (!result.replayed) publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(result.order._id), paymentStatus: result.order.paymentStatus });
    return res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
  } catch (error) {
    if (error.code === 11000) {
      try {
        const existing = await OrderTransaction.findOne({
          restaurantId: req.user.restaurant,
          requestId: String(req.get('Idempotency-Key') || '').trim(),
        });
        if (existing && sameTransaction(
          existing,
          req.params.id,
          'Payment',
          roundMoney(Number(req.body?.amount)),
          req.body?.method,
          typeof req.body?.reference === 'string' ? req.body.reference.trim() : '',
          ''
        )) {
          const order = await getOrder(req.params.id, req.user.restaurant);
          return res.json({ success: true, transaction: existing, order, replayed: true });
        }
      } catch (lookupError) {
        return sendError(res, lookupError, 'Unable to verify payment request.');
      }
    }
    return sendError(res, error, 'Unable to record payment.');
  }
};

exports.recordRefund = async (req, res) => {
  try {
    const result = await applyTransaction({ req, kind: 'Refund' });
    if (!result.replayed) publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(result.order._id), paymentStatus: result.order.paymentStatus });
    return res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
  } catch (error) {
    if (error.code === 11000) {
      try {
        const existing = await OrderTransaction.findOne({
          restaurantId: req.user.restaurant,
          requestId: String(req.get('Idempotency-Key') || '').trim(),
        });
        if (existing && sameTransaction(
          existing,
          req.params.id,
          'Refund',
          roundMoney(Number(req.body?.amount)),
          req.body?.method,
          typeof req.body?.reference === 'string' ? req.body.reference.trim() : '',
          typeof req.body?.reason === 'string' ? req.body.reason.trim() : ''
        )) {
          const order = await getOrder(req.params.id, req.user.restaurant);
          return res.json({ success: true, transaction: existing, order, replayed: true });
        }
      } catch (lookupError) {
        return sendError(res, lookupError, 'Unable to verify refund request.');
      }
    }
    return sendError(res, error, 'Unable to record refund.');
  }
};

exports.listTransactions = async (req, res) => {
  try {
    const filter = { restaurantId: req.user.restaurant };
    if (req.query.kind) {
      if (!['Payment', 'Refund'].includes(req.query.kind)) throw makeError(400, 'Transaction type filter is invalid.', 'INVALID_TRANSACTION_TYPE');
      filter.kind = req.query.kind;
    }
    const fromDate = parseDateFilter(req.query.from);
    const toDate = parseDateFilter(req.query.to, true);
    if (fromDate || toDate) {
      filter.createdAt = {};
      if (fromDate) filter.createdAt.$gte = fromDate;
      if (toDate) filter.createdAt.$lte = toDate;
      if (fromDate && toDate && fromDate > toDate) throw makeError(400, 'from must be earlier than to.', 'INVALID_DATE_RANGE');
    }
    if (req.query.search) {
      const safeSearch = String(req.query.search).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const matchedOrders = await Order.find({ restaurantId: req.user.restaurant, $or: [
        { orderNumber: { $regex: safeSearch, $options: 'i' } },
        { customerName: { $regex: safeSearch, $options: 'i' } },
        { tableNumber: { $regex: safeSearch, $options: 'i' } },
      ] }).select('_id');
      filter.$or = [
        { reference: { $regex: safeSearch, $options: 'i' } },
        { orderId: { $in: matchedOrders.map((order) => order._id) } },
      ];
    }
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const [transactions, total] = await Promise.all([
      OrderTransaction.find(filter).populate('orderId', 'orderNumber tableNumber customerName').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      OrderTransaction.countDocuments(filter),
    ]);
    return res.json({ success: true, transactions, page, limit, total });
  } catch (error) { return sendError(res, error, 'Unable to load transactions.'); }
};

exports.getOrderHistory = async (req, res) => {
  try {
    const order = await getOrder(req.params.id, req.user.restaurant);
    if (!order) return res.status(404).json({ success: false, code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const transactionFilter = {
      restaurantId: req.user.restaurant,
      orderId: order._id,
    };
    const [transactions, total] = await Promise.all([
      OrderTransaction.find(transactionFilter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      OrderTransaction.countDocuments(transactionFilter),
    ]);
    return res.json({ success: true, orderId: order._id, statusHistory: order.statusHistory, transactions, page, limit, total });
  } catch (error) {
    return sendError(res, error);
  }
};

