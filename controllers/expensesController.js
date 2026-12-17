const mongoose = require('mongoose');
const Expense = require('../models/Expense');
const RawMaterial = require('../models/RawMaterial');
const StockEntry = require('../models/StockEntry');

const rid = (req) => req.user.restaurant;
const money = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const publicExpense = (entry) => ({
  id: entry._id, _id: entry._id, date: entry.date, type: entry.type,
  category: entry.category, title: entry.title, description: entry.title,
  amount: entry.amount, paymentMode: entry.paymentMode, vendor: entry.vendor,
  note: entry.note, linkedMaterialId: entry.linkedMaterialId,
  status: entry.status,
});

exports.create = async (req, res) => {
  try {
    const body = req.body;
    const amount = money(body.amount);
    if (!body.title || !body.category || !Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ success: false, message: 'Title, category and a positive amount are required.' });
    }
    if (!['EXPENSE', 'PURCHASE'].includes(body.type || 'EXPENSE')) {
      return res.status(400).json({ success: false, message: 'Type must be EXPENSE or PURCHASE.' });
    }
    const entry = await Expense.create({
      restaurantId: rid(req), date: body.date || new Date(), type: body.type || 'EXPENSE',
      category: body.category, title: body.title, amount,
      paymentMode: body.paymentMode || 'cash', vendor: body.vendor || '', note: body.note || '',
      linkedMaterialId: body.linkedMaterialId || null,
      purchaseQuantity: body.purchaseQuantity || 0,
      createdBy: req.user._id, createdByRole: req.user.role,
    });

    if (entry.type === 'PURCHASE' && entry.linkedMaterialId && entry.purchaseQuantity > 0) {
      const material = await RawMaterial.findOneAndUpdate(
        { _id: entry.linkedMaterialId, restaurantId: rid(req) },
        [
          { $set: {
            currentStock: { $add: ['$currentStock', entry.purchaseQuantity] },
            costPerUnit: { $cond: [{ $gt: [{ $add: ['$currentStock', entry.purchaseQuantity] }, 0] }, { $divide: [{ $add: [{ $multiply: ['$currentStock', '$costPerUnit'] }, entry.amount] }, { $add: ['$currentStock', entry.purchaseQuantity] }] }, '$costPerUnit'] },
          } },
        ], { new: true }
      );
      if (material) {
        const stockEntry = await StockEntry.create({
          restaurantId: rid(req), materialId: material._id, type: 'IN',
          quantity: entry.purchaseQuantity, unitCost: entry.amount / entry.purchaseQuantity,
          totalCost: entry.amount, balanceAfter: material.currentStock,
          note: `Purchase expense ${entry._id}`, referenceId: String(entry._id),
          createdBy: req.user._id, createdByRole: req.user.role,
        });
        entry.inventoryEntryId = stockEntry._id;
        await entry.save();
      }
    }
    res.status(201).json({ success: true, expense: publicExpense(entry) });
  } catch (error) {
    res.status(error.name === 'ValidationError' ? 400 : 500).json({ success: false, message: error.message });
  }
};

exports.list = async (req, res) => {
  const filter = { restaurantId: rid(req), status: 'Active' };
  if (req.user.role === 'cashier') filter.createdBy = req.user._id;
  if (req.query.type) filter.type = req.query.type;
  if (req.query.category) filter.category = req.query.category;
  if (req.query.paymentMode) filter.paymentMode = req.query.paymentMode;
  if (req.query.vendor) filter.vendor = req.query.vendor;
  if (req.query.search) filter.$or = [{ title: { $regex: req.query.search, $options: 'i' } }, { note: { $regex: req.query.search, $options: 'i' } }];
  if (req.query.from || req.query.to) {
    filter.date = {};
    if (req.query.from) filter.date.$gte = new Date(req.query.from);
    if (req.query.to) filter.date.$lte = new Date(req.query.to);
  }
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const [entries, total] = await Promise.all([
    Expense.find(filter).sort({ date: -1 }).skip((page - 1) * limit).limit(limit),
    Expense.countDocuments(filter),
  ]);
  res.json({ success: true, expenses: entries.map(publicExpense), page, limit, total });
};

exports.one = async (req, res) => {
  const entry = await Expense.findOne({ _id: req.params.id, restaurantId: rid(req), status: 'Active' });
  if (!entry) return res.status(404).json({ success: false, message: 'Expense not found.' });
  if (req.user.role === 'cashier' && String(entry.createdBy) !== String(req.user._id)) return res.status(403).json({ success: false, message: 'Forbidden.' });
  res.json({ success: true, expense: publicExpense(entry) });
};

exports.update = async (req, res) => {
  const entry = await Expense.findOne({ _id: req.params.id, restaurantId: rid(req), status: 'Active' });
  if (!entry) return res.status(404).json({ success: false, message: 'Expense not found.' });
  if (req.user.role === 'cashier' && String(entry.createdBy) !== String(req.user._id)) return res.status(403).json({ success: false, message: 'Forbidden.' });
  ['date', 'type', 'category', 'title', 'amount', 'paymentMode', 'vendor', 'note'].forEach((key) => {
    if (req.body[key] !== undefined) entry[key] = key === 'amount' ? money(req.body[key]) : req.body[key];
  });
  await entry.save();
  res.json({ success: true, expense: publicExpense(entry) });
};

exports.remove = async (req, res) => {
  const entry = await Expense.findOne({ _id: req.params.id, restaurantId: rid(req), status: 'Active' });
  if (!entry) return res.status(404).json({ success: false, message: 'Expense not found.' });
  entry.status = 'Deleted';
  await entry.save();
  res.json({ success: true, message: 'Expense deleted.' });
};

exports.summary = async (req, res) => {
  const filter = { restaurantId: rid(req), status: 'Active' };
  if (req.query.from || req.query.to) {
    filter.date = {};
    if (req.query.from) filter.date.$gte = new Date(req.query.from);
    if (req.query.to) filter.date.$lte = new Date(req.query.to);
  }
  if (req.user.role === 'cashier') filter.createdBy = req.user._id;
  const [totals, categories, modes] = await Promise.all([
    Expense.aggregate([{ $match: filter }, { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }]),
    Expense.aggregate([{ $match: filter }, { $group: { _id: '$category', amount: { $sum: '$amount' } } }]),
    Expense.aggregate([{ $match: filter }, { $group: { _id: '$paymentMode', amount: { $sum: '$amount' } } }]),
  ]);
  res.json({ success: true, summary: { total: totals[0]?.total || 0, count: totals[0]?.count || 0, byCategory: categories, byPaymentMode: modes } });
};
