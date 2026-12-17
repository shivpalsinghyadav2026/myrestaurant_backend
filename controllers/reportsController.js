const Order = require('../models/Order');
const OrderTransaction = require('../models/OrderTransaction');
const Expense = require('../models/Expense');
const RawMaterial = require('../models/RawMaterial');
const StockEntry = require('../models/StockEntry');
const CreditCustomer = require('../models/CreditCustomer');
const LedgerEntry = require('../models/LedgerEntry');

const rid = (req) => req.user.restaurant;
const range = (req) => {
  const now = new Date();
  let from;
  if (req.query.from) from = new Date(req.query.from);
  else if (req.query.range === 'today') { from = new Date(now); from.setHours(0,0,0,0); }
  else if (req.query.range === 'yesterday') { from = new Date(now); from.setDate(from.getDate() - 1); from.setHours(0,0,0,0); }
  else if (req.query.range === 'month') { from = new Date(now.getFullYear(), now.getMonth(), 1); }
  else { from = new Date(now); from.setDate(from.getDate() - 6); from.setHours(0,0,0,0); }
  const to = req.query.to ? new Date(req.query.to) : now;
  return { $gte: from, $lte: to };
};
const money = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

exports.sales = async (req, res) => {
  const filter = { restaurantId: rid(req), createdAt: range(req), status: { $ne: 'Cancelled' } };
  const [totals, byDay] = await Promise.all([
    Order.aggregate([{ $match: filter }, { $group: { _id: null, sales: { $sum: '$grandTotal' }, count: { $sum: 1 }, tax: { $sum: '$taxAmount' } } }]),
    Order.aggregate([{ $match: filter }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, sales: { $sum: '$grandTotal' }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
  ]);
  const t = totals[0] || { sales: 0, count: 0, tax: 0 };
  res.json({ success: true, report: { totals: { sales: money(t.sales), orderCount: t.count, averageOrderValue: money(t.count ? t.sales / t.count : 0), tax: money(t.tax) }, byDay } });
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

exports.dashboard = async (req, res) => {
  const today = new Date(); today.setHours(0,0,0,0);
  const [sales, openOrders, lateOrders, todayBills, topItem] = await Promise.all([
    Order.aggregate([{ $match: { restaurantId: rid(req), createdAt: { $gte: today }, status: { $ne: 'Cancelled' } } }, { $group: { _id: null, sales: { $sum: '$grandTotal' }, bills: { $sum: 1 } } }]),
    Order.countDocuments({ restaurantId: rid(req), status: { $nin: ['Billed', 'Cancelled', 'Completed'] } }),
    Order.countDocuments({ restaurantId: rid(req), status: { $in: ['Pending', 'Confirmed', 'Preparing'] }, createdAt: { $lt: new Date(Date.now() - 10 * 60000) } }),
    Order.countDocuments({ restaurantId: rid(req), createdAt: { $gte: today }, paymentStatus: { $ne: 'Unpaid' } }),
    Order.aggregate([{ $match: { restaurantId: rid(req), status: { $ne: 'Cancelled' } } }, { $unwind: '$items' }, { $group: { _id: '$items.name', quantity: { $sum: '$items.quantity' } } }, { $sort: { quantity: -1 } }, { $limit: 1 }]),
  ]);
  const weekStart = new Date(); weekStart.setDate(weekStart.getDate() - 6); weekStart.setHours(0,0,0,0);
  const weekly = await Order.aggregate([{ $match: { restaurantId: rid(req), createdAt: { $gte: weekStart }, status: { $ne: 'Cancelled' } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, sales: { $sum: '$grandTotal' } } }, { $sort: { _id: 1 } }]);
  const expenses = await Expense.aggregate([{ $match: { restaurantId: rid(req), status: 'Active', date: { $gte: today } } }, { $group: { _id: null, amount: { $sum: '$amount' } } }]);
  res.json({ success: true, summary: {
    todaySales: money(sales[0]?.sales || 0), todayBills, openOrders, lateOrders,
    profit: money((sales[0]?.sales || 0) - (expenses[0]?.amount || 0)),
    topItem: topItem[0]?._id || '', weeklySales: weekly,
  } });
};
