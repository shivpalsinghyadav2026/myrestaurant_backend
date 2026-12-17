const mongoose = require('mongoose');
const RawMaterial = require('../models/RawMaterial');
const StockEntry = require('../models/StockEntry');

const isId = (id) => mongoose.isValidObjectId(id);
const number = (value) => Number(value);
const restaurantId = (req) => req.user.restaurant;
const creator = (req) => ({ createdBy: req.user._id, createdByRole: req.user.role });
const publicMaterial = (item) => ({
  id: item._id,
  _id: item._id,
  name: item.name,
  category: item.category,
  unit: item.unit,
  currentStock: item.currentStock,
  quantity: `${item.currentStock} ${item.unit}`,
  minStock: item.minStock,
  costPerUnit: item.costPerUnit,
  supplier: item.supplier,
  status: item.status,
});

const appendEntry = (req, material, data) => StockEntry.create({
  restaurantId: restaurantId(req),
  materialId: material._id,
  unitCost: data.unitCost ?? 0,
  totalCost: data.totalCost ?? 0,
  balanceAfter: material.currentStock,
  ...data,
  ...creator(req),
});

const findMaterial = (req, id) => RawMaterial.findOne({ _id: id, restaurantId: restaurantId(req) });

exports.createMaterial = async (req, res) => {
  try {
    const { name, category, unit, openingStock = 0, minStock = 0, costPerUnit = 0, supplier = '', status = 'Active' } = req.body;
    if (!name || !category || !unit || !['kg', 'g', 'l', 'ml', 'pcs', 'box', 'packet'].includes(unit)) {
      return res.status(400).json({ success: false, message: 'Name, category and a valid unit are required.' });
    }
    if ([openingStock, minStock, costPerUnit].some((v) => !Number.isFinite(number(v)) || number(v) < 0)) {
      return res.status(400).json({ success: false, message: 'Stock, minimum stock and cost must be non-negative numbers.' });
    }
    const material = await RawMaterial.create({
      restaurantId: restaurantId(req), name: name.trim(), category: category.trim(), unit,
      currentStock: number(openingStock), minStock: number(minStock), costPerUnit: number(costPerUnit),
      supplier: String(supplier || '').trim(), status: ['Active', 'Inactive'].includes(status) ? status : 'Active',
    });
    if (number(openingStock) > 0) {
      await appendEntry(req, material, { type: 'IN', quantity: number(openingStock), unitCost: number(costPerUnit), totalCost: number(openingStock) * number(costPerUnit), note: 'Opening stock', referenceId: 'opening-stock' });
    }
    return res.status(201).json({ success: true, material: publicMaterial(material) });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'A material with this name already exists.' });
    return res.status(error.name === 'ValidationError' ? 400 : 500).json({ success: false, message: error.message });
  }
};

exports.materials = async (req, res) => {
  const filter = { restaurantId: restaurantId(req) };
  if (req.query.search) filter.name = { $regex: String(req.query.search).trim(), $options: 'i' };
  if (req.query.category) filter.category = req.query.category;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.lowStock === 'true') filter.$expr = { $lte: ['$currentStock', '$minStock'] };
  const materials = await RawMaterial.find(filter).sort({ name: 1 });
  res.json({ success: true, materials: materials.map(publicMaterial) });
};

exports.oneMaterial = async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid material ID.' });
  const material = await findMaterial(req, req.params.id);
  if (!material) return res.status(404).json({ success: false, message: 'Material not found.' });
  const history = await StockEntry.find({ restaurantId: restaurantId(req), materialId: material._id }).sort({ date: -1 }).limit(20);
  res.json({ success: true, material: publicMaterial(material), history });
};

exports.updateMaterial = async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid material ID.' });
  const material = await findMaterial(req, req.params.id);
  if (!material) return res.status(404).json({ success: false, message: 'Material not found.' });
  const allowed = ['name', 'category', 'unit', 'minStock', 'costPerUnit', 'supplier', 'status'];
  allowed.forEach((key) => {
    if (req.body[key] !== undefined) material[key] = req.body[key];
  });
  try { await material.save(); } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'A material with this name already exists.' });
    return res.status(400).json({ success: false, message: error.message });
  }
  res.json({ success: true, material: publicMaterial(material) });
};

exports.updateStatus = async (req, res) => {
  if (!['Active', 'Inactive'].includes(req.body.status)) return res.status(400).json({ success: false, message: 'Status must be Active or Inactive.' });
  const material = await RawMaterial.findOneAndUpdate(
    { _id: req.params.id, restaurantId: restaurantId(req) },
    { $set: { status: req.body.status } }, { new: true, runValidators: true }
  );
  if (!material) return res.status(404).json({ success: false, message: 'Material not found.' });
  res.json({ success: true, material: publicMaterial(material) });
};

exports.deleteMaterial = async (req, res) => {
  const hasHistory = await StockEntry.exists({ restaurantId: restaurantId(req), materialId: req.params.id });
  if (hasHistory) {
    await RawMaterial.findOneAndUpdate({ _id: req.params.id, restaurantId: restaurantId(req) }, { $set: { status: 'Inactive' } });
    return res.status(409).json({ success: false, message: 'Material has stock history and was deactivated instead.', deactivated: true });
  }
  const deleted = await RawMaterial.findOneAndDelete({ _id: req.params.id, restaurantId: restaurantId(req) });
  if (!deleted) return res.status(404).json({ success: false, message: 'Material not found.' });
  res.json({ success: true, message: 'Material deleted.' });
};

const stockIn = async (req, res) => {
  const { materialId, quantity, unitCost = 0, supplier = '', note = '' } = req.body;
  if (!isId(materialId) || !Number.isFinite(number(quantity)) || number(quantity) <= 0 || !Number.isFinite(number(unitCost)) || number(unitCost) < 0) {
    return res.status(400).json({ success: false, message: 'A material, positive quantity and valid unit cost are required.' });
  }
  const qty = number(quantity);
  const cost = number(unitCost);
  const updated = await RawMaterial.findOneAndUpdate(
    { _id: materialId, restaurantId: restaurantId(req) },
    [
      {
        $set: {
          currentStock: { $add: ['$currentStock', qty] },
          costPerUnit: {
            $cond: [
              { $gt: [{ $add: ['$currentStock', qty] }, 0] },
              { $divide: [{ $add: [{ $multiply: ['$currentStock', '$costPerUnit'] }, qty * cost] }, { $add: ['$currentStock', qty] }] },
              cost,
            ],
          },
          ...(String(supplier || '').trim() ? { supplier: String(supplier).trim() } : {}),
        },
      },
    ],
    { new: true, updatePipeline: true }
  );
  if (!updated) return res.status(404).json({ success: false, message: 'Material not found.' });
  await appendEntry(req, updated, { type: 'IN', quantity: qty, unitCost: cost, totalCost: qty * cost, note, referenceId: req.body.referenceId || '' });
  res.json({ success: true, material: publicMaterial(updated) });
};
exports.stockIn = stockIn;

const decreaseStock = async (req, res, type, reasonDefault = '') => {
  const { materialId, quantity, reason = reasonDefault, note = '' } = req.body;
  if (!isId(materialId) || !Number.isFinite(number(quantity)) || number(quantity) <= 0) {
    return res.status(400).json({ success: false, message: 'A material and positive quantity are required.' });
  }
  const qty = number(quantity);
  const material = await RawMaterial.findOneAndUpdate(
    { _id: materialId, restaurantId: restaurantId(req), currentStock: { $gte: qty } },
    { $inc: { currentStock: -qty } }, { new: true }
  );
  if (!material) return res.status(409).json({ success: false, message: 'Insufficient stock for this operation.' });
  await appendEntry(req, material, { type, quantity: qty, unitCost: material.costPerUnit, totalCost: qty * material.costPerUnit, reason, note, referenceId: req.body.referenceId || '' });
  res.json({ success: true, material: publicMaterial(material) });
};
exports.stockOut = (req, res) => decreaseStock(req, res, 'OUT', req.body.reason || 'Issued');
exports.wastage = (req, res) => decreaseStock(req, res, 'WASTAGE', req.body.reason || 'Wastage');

exports.adjust = async (req, res) => {
  const { materialId, stockCount, note = '' } = req.body;
  if (!isId(materialId) || !Number.isFinite(number(stockCount)) || number(stockCount) < 0) {
    return res.status(400).json({ success: false, message: 'A material and non-negative counted stock are required.' });
  }
  const material = await findMaterial(req, materialId);
  if (!material) return res.status(404).json({ success: false, message: 'Material not found.' });
  const difference = number(stockCount) - material.currentStock;
  if (difference === 0) return res.json({ success: true, material: publicMaterial(material) });
  const updated = await RawMaterial.findOneAndUpdate(
    { _id: materialId, restaurantId: restaurantId(req) },
    { $set: { currentStock: number(stockCount) } }, { new: true }
  );
  await appendEntry(req, updated, { type: 'ADJUST', quantity: Math.abs(difference), unitCost: updated.costPerUnit, totalCost: Math.abs(difference) * updated.costPerUnit, note, referenceId: req.body.referenceId || '' });
  res.json({ success: true, material: publicMaterial(updated) });
};

exports.history = async (req, res) => {
  const filter = { restaurantId: restaurantId(req) };
  if (req.query.materialId) filter.materialId = req.query.materialId;
  if (req.query.type) filter.type = req.query.type;
  if (req.query.from || req.query.to) {
    filter.date = {};
    if (req.query.from) filter.date.$gte = new Date(req.query.from);
    if (req.query.to) filter.date.$lte = new Date(req.query.to);
  }
  const page = Math.max(1, number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, number(req.query.limit) || 20));
  const [entries, total] = await Promise.all([
    StockEntry.find(filter).populate('materialId', 'name unit').sort({ date: -1 }).skip((page - 1) * limit).limit(limit),
    StockEntry.countDocuments(filter),
  ]);
  res.json({ success: true, entries, page, limit, total });
};

exports.summary = async (req, res) => {
  const rid = restaurantId(req);
  const materials = await RawMaterial.find({ restaurantId: rid });
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const [usage, wastage] = await Promise.all([
    StockEntry.aggregate([{ $match: { restaurantId: rid, type: 'SALE_USAGE', date: { $gte: start } } }, { $group: { _id: null, quantity: { $sum: '$quantity' }, cost: { $sum: '$totalCost' } } }]),
    StockEntry.aggregate([{ $match: { restaurantId: rid, type: 'WASTAGE', date: { $gte: start } } }, { $group: { _id: null, quantity: { $sum: '$quantity' }, cost: { $sum: '$totalCost' } } }]),
  ]);
  res.json({
    success: true,
    summary: {
      totalMaterials: materials.length,
      totalStockValue: materials.reduce((sum, item) => sum + item.currentStock * item.costPerUnit, 0),
      lowStockCount: materials.filter((item) => item.currentStock <= item.minStock).length,
      outOfStockCount: materials.filter((item) => item.currentStock === 0).length,
      todayUsage: usage[0]?.quantity || 0,
      todayWastage: wastage[0]?.quantity || 0,
    },
  });
};

exports.lowStock = async (req, res) => {
  const materials = await RawMaterial.find({ restaurantId: restaurantId(req), $expr: { $lte: ['$currentStock', '$minStock'] } }).sort({ currentStock: 1 });
  res.json({ success: true, materials: materials.map(publicMaterial) });
};
