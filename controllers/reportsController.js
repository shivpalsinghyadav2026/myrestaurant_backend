const Order = require('../models/Order');
const OrderTransaction = require('../models/OrderTransaction');
const Expense = require('../models/Expense');
const RawMaterial = require('../models/RawMaterial');
const StockEntry = require('../models/StockEntry');
const CreditCustomer = require('../models/CreditCustomer');
const LedgerEntry = require('../models/LedgerEntry');
const Table = require('../models/Table');
const KitchenTicket = require('../models/KitchenTicket');
const AuditLog = require('../models/AuditLog');

const rid = (req) => req.user.restaurant;
const nepalDateKey = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
};
const nepalDayStart = (date = new Date()) => new Date(`${nepalDateKey(date)}T00:00:00+05:45`);
const addCalendarDays = (dateKey, amount) => {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + amount));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
};
const startOfNepalDate = (dateKey) => new Date(`${dateKey}T00:00:00+05:45`);
const range = (req) => {
  const now = new Date();
  const todayKey = nepalDateKey(now);
  let from;
  if (req.query.from) {
    from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? startOfNepalDate(req.query.from) : new Date(req.query.from);
    if (Number.isNaN(from.getTime())) throw Object.assign(new Error('from date is invalid.'), { status: 400 });
  }
  else if (req.query.range === 'today') from = startOfNepalDate(todayKey);
  else if (req.query.range === 'yesterday') from = startOfNepalDate(addCalendarDays(todayKey, -1));
  else if (req.query.range === 'month') from = startOfNepalDate(`${todayKey.slice(0, 7)}-01`);
  else from = startOfNepalDate(addCalendarDays(todayKey, -6));
  let to = req.query.to ? (/^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? startOfNepalDate(addCalendarDays(req.query.to, 1)) : new Date(req.query.to)) : now;
  if (Number.isNaN(to.getTime())) throw Object.assign(new Error('to date is invalid.'), { status: 400 });
  if (req.query.to && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)) to = new Date(to.getTime() - 1);
  if (from && from > to) throw Object.assign(new Error('from must be earlier than to.'), { status: 400 });
  return { $gte: from, $lte: to };
};
const money = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

exports.sales = async (req, res) => {
  const filter = { restaurantId: rid(req), createdAt: range(req), status: { $ne: 'Cancelled' } };
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const [totals, byDay] = await Promise.all([
    Order.aggregate([{ $match: filter }, { $group: { _id: null, sales: { $sum: '$grandTotal' }, count: { $sum: 1 }, tax: { $sum: '$taxAmount' } } }]),
    Order.aggregate([{ $match: filter }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, sales: { $sum: '$grandTotal' }, count: { $sum: 1 } } }, { $sort: { _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit }]),
  ]);
  const groupedCount = await Order.aggregate([{ $match: filter }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } } } }, { $count: 'total' }]);
  byDay.reverse();
  const t = totals[0] || { sales: 0, count: 0, tax: 0 };
  res.json({ success: true, report: { totals: { sales: money(t.sales), orderCount: t.count, averageOrderValue: money(t.count ? t.sales / t.count : 0), tax: money(t.tax) }, byDay, page, limit, totalDays: groupedCount[0]?.total || 0 } });
};

exports.paymentModes = async (req, res) => {
  const report = await OrderTransaction.aggregate([
    { $match: { restaurantId: rid(req), kind: 'Payment', createdAt: range(req) } },
    { $group: { _id: '$method', amount: { $sum: '$amount' }, count: { $sum: 1 } } },
  ]);
  res.json({ success: true, report });
};

exports.topItems = async (req, res) => {
  const report = await Order.aggregate([
    { $match: { restaurantId: rid(req), createdAt: range(req), status: { $ne: 'Cancelled' } } },
    { $unwind: '$items' },
    { $group: { _id: '$items.name', quantity: { $sum: '$items.quantity' }, revenue: { $sum: { $multiply: ['$items.quantity', '$items.unitPrice'] } } } },
    { $sort: { quantity: -1 } },
  ]);
  res.json({ success: true, top: report, bottom: [...report].reverse() });
};

exports.tax = async (req, res) => {
  const report = await Order.aggregate([{ $match: { restaurantId: rid(req), createdAt: range(req), status: { $ne: 'Cancelled' } } }, { $group: { _id: null, tax: { $sum: '$taxAmount' } } }]);
  res.json({ success: true, report: { taxCollected: money(report[0]?.tax || 0) } });
};

exports.refunds = async (req, res) => {
  const report = await OrderTransaction.aggregate([{ $match: { restaurantId: rid(req), kind: 'Refund', createdAt: range(req) } }, { $group: { _id: null, refunds: { $sum: '$amount' } } }]);
  const discounts = await Order.aggregate([{ $match: { restaurantId: rid(req), createdAt: range(req) } }, { $group: { _id: null, discounts: { $sum: '$discountAmount' } } }]);
  res.json({ success: true, report: { refunds: money(report[0]?.refunds || 0), discounts: money(discounts[0]?.discounts || 0) } });
};

exports.expenses = async (req, res) => {
  const report = await Expense.aggregate([{ $match: { restaurantId: rid(req), status: 'Active', date: range(req) } }, { $group: { _id: '$category', amount: { $sum: '$amount' } } }]);
  res.json({ success: true, report });
};

exports.profit = async (req, res) => {
  const sales = await Order.aggregate([{ $match: { restaurantId: rid(req), createdAt: range(req), status: { $ne: 'Cancelled' } } }, { $group: { _id: null, amount: { $sum: '$grandTotal' } } }]);
  const expenses = await Expense.aggregate([{ $match: { restaurantId: rid(req), status: 'Active', date: range(req) } }, { $group: { _id: null, amount: { $sum: '$amount' } } }]);
  const purchases = await Expense.aggregate([{ $match: { restaurantId: rid(req), status: 'Active', type: 'PURCHASE', date: range(req) } }, { $group: { _id: null, amount: { $sum: '$amount' } } }]);
  const s = sales[0]?.amount || 0;
  const e = (expenses[0]?.amount || 0) - (purchases[0]?.amount || 0);
  res.json({ success: true, report: { sales: money(s), expenses: money(expenses[0]?.amount || 0), purchases: money(purchases[0]?.amount || 0), profit: money(s - e - (purchases[0]?.amount || 0)) } });
};

exports.staff = async (req, res) => {
  const report = await Order.aggregate([{ $match: { restaurantId: rid(req), createdAt: range(req), status: { $ne: 'Cancelled' } } }, { $group: { _id: '$createdBy', orders: { $sum: 1 }, sales: { $sum: '$grandTotal' } } }]);
  res.json({ success: true, report });
};

exports.credit = async (req, res) => {
  const customers = await CreditCustomer.find({ restaurantId: rid(req) });
  const collections = await LedgerEntry.aggregate([{ $match: { restaurantId: rid(req), type: 'PAYMENT', date: range(req) } }, { $group: { _id: null, amount: { $sum: '$amount' } } }]);
  res.json({ success: true, report: { outstanding: money(customers.reduce((s,c) => s + c.totalDue, 0)), collections: money(collections[0]?.amount || 0), customersWithDue: customers.filter((c) => c.totalDue > 0).length } });
};

exports.inventory = async (req, res) => {
  const materials = await RawMaterial.find({ restaurantId: rid(req) });
  const start = range(req).$gte;
  const entries = await StockEntry.aggregate([{ $match: { restaurantId: rid(req), date: { $gte: start } } }, { $group: { _id: '$type', quantity: { $sum: '$quantity' } } }]);
  res.json({ success: true, report: { stockValue: money(materials.reduce((s,m) => s + m.currentStock * m.costPerUnit, 0)), lowStock: materials.filter((m) => m.currentStock <= m.minStock).length, entries } });
};

exports.auditLogs = async (req, res) => {
  const filter = { restaurantId: rid(req) };
  if (req.query.role) filter.actorRole = req.query.role;
  if (req.query.method) filter.method = req.query.method;
  if (req.query.from || req.query.to) {
    filter.createdAt = {};
    if (req.query.from) filter.createdAt.$gte = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? startOfNepalDate(req.query.from) : new Date(req.query.from);
    if (req.query.to) {
      let to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)
        ? new Date(startOfNepalDate(addCalendarDays(req.query.to, 1)).getTime() - 1)
        : new Date(req.query.to);
      filter.createdAt.$lte = to;
    }
    if (Object.values(filter.createdAt).some((date) => Number.isNaN(date.getTime()))) return res.status(400).json({ success: false, message: 'Date filter is invalid.' });
  }
  if (req.query.search) {
    const safe = String(req.query.search).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { actorName: { $regex: safe, $options: 'i' } },
      { resource: { $regex: safe, $options: 'i' } },
      { method: { $regex: safe, $options: 'i' } },
    ];
  }
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const [entries, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    AuditLog.countDocuments(filter),
  ]);
  return res.json({ success: true, entries, page, limit, total });
};

exports.dashboard = async (req, res) => {
  const today = nepalDayStart();
  const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
  const [sales, openOrders, lateOrders, todayBills, topItem, activeTables, pendingPayments, billRequests, kitchenActivity, todayExpenses, waiterServed] = await Promise.all([
    Order.aggregate([{ $match: { restaurantId: rid(req), createdAt: { $gte: today, $lt: tomorrow }, status: { $ne: 'Cancelled' } } }, { $group: { _id: null, sales: { $sum: '$grandTotal' }, bills: { $sum: 1 } } }]),
    Order.countDocuments({ restaurantId: rid(req), status: { $nin: ['Billed', 'Cancelled', 'Completed'] } }),
    Order.countDocuments({ restaurantId: rid(req), status: { $in: ['Pending', 'Confirmed', 'Preparing'] }, createdAt: { $lt: new Date(Date.now() - 10 * 60000) } }),
    Order.countDocuments({ restaurantId: rid(req), createdAt: { $gte: today, $lt: tomorrow }, paymentStatus: { $ne: 'Unpaid' } }),
    Order.aggregate([{ $match: { restaurantId: rid(req), createdAt: { $gte: today, $lt: tomorrow }, status: { $ne: 'Cancelled' } } }, { $unwind: '$items' }, { $group: { _id: '$items.name', quantity: { $sum: '$items.quantity' } } }, { $sort: { quantity: -1 } }, { $limit: 1 }]),
    Table.countDocuments({ restaurantId: rid(req), status: 'occupied' }),
    Order.countDocuments({ restaurantId: rid(req), paymentStatus: { $in: ['Unpaid', 'Partial'] }, status: { $nin: ['Cancelled', 'Completed'] } }),
    Order.countDocuments({ restaurantId: rid(req), billRequestedAt: { $ne: null }, paymentStatus: { $in: ['Unpaid', 'Partial'] } }),
    KitchenTicket.countDocuments({ restaurantId: rid(req), status: { $in: ['Pending', 'Preparing', 'Ready'] } }),
    Expense.aggregate([{ $match: { restaurantId: rid(req), status: 'Active', date: { $gte: today, $lt: tomorrow } } }, { $group: { _id: null, amount: { $sum: '$amount' } } }]),
    req.user.role === 'waiter' ? Order.aggregate([
      { $match: { restaurantId: rid(req), statusHistory: { $elemMatch: { to: 'Served', by: req.user._id, at: { $gte: today, $lt: tomorrow } } } } },
      { $unwind: '$statusHistory' },
      { $match: { 'statusHistory.to': 'Served', 'statusHistory.by': req.user._id, 'statusHistory.at': { $gte: today, $lt: tomorrow } } },
      { $group: { _id: '$_id' } },
      { $count: 'count' },
    ]) : Promise.resolve([]),
  ]);
  const weekStart = new Date(today.getTime() - 6 * 24 * 60 * 60 * 1000);
  const weekly = await Order.aggregate([{ $match: { restaurantId: rid(req), createdAt: { $gte: weekStart, $lt: tomorrow }, status: { $ne: 'Cancelled' } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: '+05:45' } }, sales: { $sum: '$grandTotal' } } }, { $sort: { _id: 1 } }]);
  const summary = {
    todaySales: money(sales[0]?.sales || 0), todayBills, openOrders, lateOrders,
    todayExpenses: money(todayExpenses[0]?.amount || 0),
    topItem: topItem[0]?._id || '', weeklySales: weekly,
    activeTables, pendingPayments, billRequests, kitchenActivity,
    ...(req.user.role === 'waiter' ? { waiterServedToday: waiterServed[0]?.count || 0 } : {}),
  };
  const canSeeFinancials = req.user.role === 'owner' || req.user.role === 'cashier'
    || (req.user.role === 'manager' && (req.accountType !== 'staff' || (req.user.modulePermissions || []).includes('reports')));
  if (!canSeeFinancials) {
    delete summary.todaySales;
    delete summary.todayBills;
    delete summary.todayExpenses;
    delete summary.topItem;
    delete summary.weeklySales;
  }
  if (req.user.role === 'waiter' || req.user.role === 'kitchen') delete summary.pendingPayments;
  if (req.user.role === 'kitchen') {
    delete summary.activeTables;
    delete summary.billRequests;
    delete summary.openOrders;
    delete summary.lateOrders;
  }
  res.json({ success: true, summary });
};
