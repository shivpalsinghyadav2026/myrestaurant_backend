const mongoose = require('mongoose');
const KitchenTicket = require('../models/KitchenTicket');
const Order = require('../models/Order');
const Table = require('../models/Table');
const withMongoTransaction = require('../utils/withMongoTransaction');
const { publishRestaurantEvent } = require('../utils/realtime');

const KOT_STATUSES = ['Pending', 'Preparing', 'Ready', 'Picked Up', 'Served', 'Cancelled'];
const ITEM_STATUSES = ['Pending', 'Preparing', 'Ready', 'Picked Up', 'Served', 'Cancelled'];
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
    const isActiveQueue = (!req.query.status || ['Pending', 'Preparing', 'Ready'].includes(req.query.status)) && !req.query.from && !req.query.to;
    // The default queue is operational work only. Completed tickets remain
    // available through explicit status/date filters and are never deleted.
    if (!req.query.status && !req.query.from && !req.query.to) {
      filter.status = { $in: ['Pending', 'Preparing', 'Ready'] };
    }
    if (isActiveQueue) {
      const closedOrderIds = await Order.find({
        restaurantId: req.user.restaurant,
        status: { $in: ['Served', 'Completed', 'Cancelled'] },
      }).distinct('_id');
      filter.orderId = { $nin: closedOrderIds };
    }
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
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const [tickets, total] = await Promise.all([
      KitchenTicket.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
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
      if (status === 'Picked Up' && !['waiter', 'owner', 'manager'].includes(role)) {
        throw makeError(403, 'Only waiters, managers or owners can mark a KOT picked up.', 'KOT_STATUS_NOT_ALLOWED');
      }
      if (status === 'Served' && !['waiter', 'owner', 'manager'].includes(role)) {
        throw makeError(403, 'Only waiters, managers or owners can mark a KOT served.', 'KOT_STATUS_NOT_ALLOWED');
      }
      if (status === 'Cancelled' && !['owner', 'manager'].includes(role)) {
        throw makeError(403, 'Only an owner or manager can cancel a KOT.', 'KOT_CANCEL_NOT_ALLOWED');
      }

      const validTransition =
        (current.status === 'Pending' && status === 'Preparing') ||
        (current.status === 'Preparing' && status === 'Ready') ||
        (current.status === 'Ready' && ['Picked Up', 'Served'].includes(status)) ||
        (current.status === 'Picked Up' && status === 'Served') ||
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
      if (status !== 'Cancelled') current.items.forEach((item) => { item.status = status; });
      current.statusHistory.push({ from: previous, to: status, by: req.user._id, note });
      await current.save({ session });

      if (status === 'Cancelled') {
        const previousOrderStatus = order.status;
        order.status = 'Cancelled';
        order.cancelReason = note;
        order.statusHistory.push({ from: previousOrderStatus, to: 'Cancelled', by: req.user._id, note });
      } else {
        const previousOrderStatus = order.status;
        const orderItemStatuses = order.items.map((orderItem) => {
          const ticketItem = current.items.find((item) => idOf(item.menuItemId) === idOf(orderItem.menuItemId));
          if (ticketItem) orderItem.status = status;
          return orderItem.status || 'Pending';
        });
        const activeStatuses = orderItemStatuses.filter((entry) => entry !== 'Cancelled');
        const aggregateStatus = activeStatuses.length && activeStatuses.every((entry) => entry === 'Served')
          ? 'Served'
          : activeStatuses.includes('Preparing') ? 'Preparing'
            : activeStatuses.includes('Pending') ? 'Confirmed'
              : activeStatuses.includes('Ready') ? 'Ready'
                : activeStatuses.includes('Picked Up') ? 'Picked Up' : previousOrderStatus;
        order.status = aggregateStatus;
        if (previousOrderStatus !== aggregateStatus) {
          order.statusHistory.push({ from: previousOrderStatus, to: aggregateStatus, by: req.user._id, note });
        }
      }
      await order.save({ session });
      if (status === 'Cancelled') await releaseTableWhenNoOpenOrders(order, session);
      return current;
    });
    publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(ticket.orderId), ticketId: String(ticket._id) });
    return res.json({ success: true, ticket });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.updateTicketItemStatus = async (req, res) => {
  const { status, note = '' } = req.body || {};
  if (!ITEM_STATUSES.includes(status)) return res.status(400).json({ success: false, code: 'INVALID_STATUS', message: 'Item status is invalid.' });
  if (typeof note !== 'string' || note.length > 500) return res.status(400).json({ success: false, code: 'INVALID_NOTE', message: 'Status note must be text up to 500 characters.' });
  if (!isValidId(req.params.id) || !isValidId(req.params.itemId)) return res.status(400).json({ success: false, code: 'INVALID_ID', message: 'KOT or item ID is invalid.' });
  try {
    const result = await withMongoTransaction(async (session) => {
      const ticket = await KitchenTicket.findOne({ _id: req.params.id, restaurantId: req.user.restaurant }).session(session);
      if (!ticket) throw makeError(404, 'KOT not found.', 'KOT_NOT_FOUND');
      const ticketItem = ticket.items.find((entry) => idOf(entry) === req.params.itemId);
      if (!ticketItem) throw makeError(404, 'KOT item not found.', 'KOT_ITEM_NOT_FOUND');
      const role = req.user.role;
      if (['Preparing', 'Ready'].includes(status) && !['kitchen', 'owner', 'manager'].includes(role)) throw makeError(403, 'Kitchen staff or management can update preparation status.', 'ITEM_STATUS_NOT_ALLOWED');
      if (['Picked Up', 'Served'].includes(status) && !['waiter', 'owner', 'manager'].includes(role)) throw makeError(403, 'Waiters or management can update service status.', 'ITEM_STATUS_NOT_ALLOWED');
      const transitions = {
        Pending: ['Preparing', 'Cancelled'], Preparing: ['Ready', 'Cancelled'],
        Ready: ['Picked Up', 'Served', 'Cancelled'], 'Picked Up': ['Served'],
        Served: [], Cancelled: [],
      };
      const previous = (ticketItem.status === 'Pending' && ticket.status !== 'Pending') ? ticket.status : (ticketItem.status || ticket.status || 'Pending');
      if (!transitions[previous]?.includes(status)) throw makeError(409, 'This item status transition is not allowed.', 'INVALID_ITEM_TRANSITION');
      const order = await Order.findOne({ _id: ticket.orderId, restaurantId: req.user.restaurant }).session(session);
      if (!order) throw makeError(404, 'Order not found for this KOT.', 'ORDER_NOT_FOUND');
      ticketItem.status = status;
      ticket.statusHistory.push({ from: previous, to: status, by: req.user._id, note });
      const orderItem = order.items.find((item) => idOf(item.menuItemId) === idOf(ticketItem.menuItemId));
      if (orderItem) orderItem.status = status;
      const ticketStatuses = ticket.items.map((item) => item.status || ticket.status || 'Pending');
      ticket.status = ticketStatuses.every((entry) => entry === 'Cancelled') ? 'Cancelled'
        : ticketStatuses.every((entry) => ['Served', 'Cancelled'].includes(entry)) ? 'Served'
          : ticketStatuses.every((entry) => ['Ready', 'Picked Up', 'Served', 'Cancelled'].includes(entry)) ? 'Ready'
            : ticketStatuses.some((entry) => ['Preparing', 'Ready', 'Picked Up', 'Served'].includes(entry)) ? 'Preparing' : 'Pending';
      const activeOrderStatuses = order.items.map((item) => item.status || 'Pending').filter((entry) => entry !== 'Cancelled');
      const nextOrderStatus = activeOrderStatuses.length && activeOrderStatuses.every((entry) => entry === 'Served') ? 'Served'
        : activeOrderStatuses.some((entry) => entry === 'Preparing') ? 'Preparing'
          : activeOrderStatuses.some((entry) => entry === 'Pending') ? 'Confirmed'
            : activeOrderStatuses.some((entry) => entry === 'Ready') ? 'Ready'
              : activeOrderStatuses.some((entry) => entry === 'Picked Up') ? 'Picked Up' : order.status;
      if (nextOrderStatus !== order.status) {
        order.statusHistory.push({ from: order.status, to: nextOrderStatus, by: req.user._id, note });
        order.status = nextOrderStatus;
      }
      await ticket.save({ session });
      await order.save({ session });
      return { ticket, order };
    });
    publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(result.order._id), ticketId: String(result.ticket._id) });
    return res.json({ success: true, ...result });
  } catch (error) { return sendError(res, error); }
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
    publishRestaurantEvent(req.user.restaurant, 'order:changed', { orderId: String(ticket.orderId), ticketId: String(ticket._id) });
    return res.json({ success: true, ticket, reissued: true });
  } catch (error) {
    return sendError(res, error);
  }
};
