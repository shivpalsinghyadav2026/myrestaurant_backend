const mongoose = require('mongoose');
const KitchenTicket = require('../models/KitchenTicket');
const Order = require('../models/Order');
const Table = require('../models/Table');
const withMongoTransaction = require('../utils/withMongoTransaction');

const KOT_STATUSES = ['Pending', 'Preparing', 'Ready', 'Cancelled'];
const makeError = (status, message, code) => Object.assign(new Error(message), { status, apiCode: code });
const isValidId = (id) => mongoose.isValidObjectId(id);
const idOf = (value) => String(value?._id || value);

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

const sendError = (res, error, fallback = 'Unable to process KOT request.') => {
  let status = error.status || error.statusCode || 500;
  let message = status < 500 ? error.message : fallback;
  let code = error.apiCode || 'KOT_ERROR';
  if (error.code === 11000) {
    status = 409;
    message = 'A duplicate KOT was detected.';
    code = 'DUPLICATE_KOT';
  } else if (error.name === 'ValidationError') {
    status = 400;
    message = Object.values(error.errors).map((entry) => entry.message).join(', ');
    code = 'VALIDATION_ERROR';
  }
  return res.status(status).json({ success: false, code, message });
};

exports.listTickets = async (req, res) => {
  try {
    const filter = { restaurantId: req.user.restaurant };
    if (req.query.status) {
      if (!KOT_STATUSES.includes(req.query.status)) throw makeError(400, 'KOT status filter is invalid.', 'INVALID_STATUS');
      filter.status = req.query.status;
    }
    if (req.query.orderId) {
      if (!isValidId(req.query.orderId)) throw makeError(400, 'Order ID filter is invalid.', 'INVALID_ORDER_ID');
      filter.orderId = req.query.orderId;
    }
    if (req.query.from || req.query.to) {
      filter.createdAt = {};
      if (req.query.from) {
        const from = new Date(req.query.from);
        if (Number.isNaN(from.getTime())) throw makeError(400, 'from date is invalid.', 'INVALID_DATE');
        filter.createdAt.$gte = from;
      }
      if (req.query.to) {
        const to = new Date(req.query.to);
        if (Number.isNaN(to.getTime())) throw makeError(400, 'to date is invalid.', 'INVALID_DATE');
        if (/^\d{4}-\d{2}-\d{2}$/.test(req.query.to)) to.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = to;
      }
    }
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const [tickets, total] = await Promise.all([
      KitchenTicket.find(filter).sort({ createdAt: 1 }).skip((page - 1) * limit).limit(limit),
      KitchenTicket.countDocuments(filter),
    ]);
    return res.json({ success: true, page, limit, total, tickets });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.getTicketById = async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ success: false, code: 'INVALID_KOT_ID', message: 'Invalid KOT ID.' });
  try {
    const ticket = await KitchenTicket.findOne({
      _id: req.params.id,
      restaurantId: req.user.restaurant,
    });
    if (!ticket) return res.status(404).json({ success: false, code: 'KOT_NOT_FOUND', message: 'KOT not found.' });
    return res.json({ success: true, ticket });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.updateTicketStatus = async (req, res) => {
  const { status, note = '' } = req.body || {};
  if (!KOT_STATUSES.includes(status)) {
    return res.status(400).json({ success: false, code: 'INVALID_STATUS', message: 'KOT status is invalid.' });
  }
  if (typeof note !== 'string' || note.length > 500) {
    return res.status(400).json({ success: false, code: 'INVALID_NOTE', message: 'KOT note must be text up to 500 characters.' });
  }

  try {
    const ticket = await withMongoTransaction(async (session) => {
      if (!isValidId(req.params.id)) throw makeError(400, 'Invalid KOT ID.', 'INVALID_KOT_ID');
      const current = await KitchenTicket.findOne({
        _id: req.params.id,
        restaurantId: req.user.restaurant,
      }).session(session);
      if (!current) throw makeError(404, 'KOT not found.', 'KOT_NOT_FOUND');

      const role = req.user.role;
      if (role === 'kitchen' && !['Preparing', 'Ready'].includes(status)) {
        throw makeError(403, 'Kitchen staff can only mark a KOT as preparing or ready.', 'KOT_STATUS_NOT_ALLOWED');
      }
      if (status === 'Cancelled' && !['owner', 'manager'].includes(role)) {
        throw makeError(403, 'Only an owner or manager can cancel a KOT.', 'KOT_CANCEL_NOT_ALLOWED');
      }

      const validTransition =
        (current.status === 'Pending' && status === 'Preparing') ||
        (current.status === 'Preparing' && status === 'Ready') ||
        (['Pending', 'Preparing', 'Ready'].includes(current.status) && status === 'Cancelled');
      if (!validTransition) throw makeError(409, 'This KOT status transition is not allowed.', 'INVALID_KOT_TRANSITION');

      const order = await Order.findOne({
        _id: current.orderId,
        restaurantId: req.user.restaurant,
      }).session(session);
      if (!order) throw makeError(404, 'Order not found for this KOT.', 'ORDER_NOT_FOUND');
      if (order.status === 'Cancelled' || order.status === 'Completed') {
        throw makeError(409, 'Closed orders cannot receive KOT status changes.', 'ORDER_CLOSED');
      }

      const previous = current.status;
      current.status = status;
      current.statusHistory.push({ from: previous, to: status, by: req.user._id, note });
      await current.save({ session });

      if (status === 'Cancelled') {
        const previousOrderStatus = order.status;
        order.status = 'Cancelled';
        order.cancelReason = note;
        order.statusHistory.push({ from: previousOrderStatus, to: 'Cancelled', by: req.user._id, note });
      } else {
        const previousOrderStatus = order.status;
        order.status = status;
        order.statusHistory.push({ from: previousOrderStatus, to: status, by: req.user._id, note });
      }
      await order.save({ session });
      if (status === 'Cancelled') await releaseTableWhenNoOpenOrders(order, session);
      return current;
    });
    return res.json({ success: true, ticket });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.reissueTicket = async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ success: false, code: 'INVALID_KOT_ID', message: 'Invalid KOT ID.' });
  const reason = req.body?.reason === undefined ? '' : req.body.reason;
  if (typeof reason !== 'string' || reason.length > 500) {
    return res.status(400).json({ success: false, code: 'INVALID_REASON', message: 'Reissue reason must be text up to 500 characters.' });
  }
  try {
    const ticket = await KitchenTicket.findOneAndUpdate(
      { _id: req.params.id, restaurantId: req.user.restaurant, status: { $ne: 'Cancelled' } },
      {
        $inc: { reissueCount: 1 },
        $push: { reissueHistory: { by: req.user._id, reason: reason.trim(), at: new Date() } },
      },
      { new: true, runValidators: true }
    );
    if (!ticket) return res.status(404).json({ success: false, code: 'KOT_NOT_FOUND', message: 'Active KOT not found.' });
    return res.json({ success: true, ticket, reissued: true });
  } catch (error) {
    return sendError(res, error);
  }
};
