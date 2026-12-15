const Plan = require('../models/Plan');
const Restaurant = require('../models/Restaurant');
const asyncHandler = require('../middleware/asyncHandler');

const num = (v) => (v === '' || v === undefined || v === null ? NaN : Number(v));

const mongoose = require('mongoose');

// A plan is only: name, price, how many days of access, features text, active/inactive.
// No limit on devices, staff or orders. Access depends only on the expiry date.
module.exports = mongoose.model('Plan', new mongoose.Schema({
  name: { type: String, required: true, unique: true, trim: true },
  price: { type: Number, required: true, min: 0 },
  validity: { type: Number, required: true, min: 1 },   // days of access
  features: { type: [String], default: [] },
  status: { type: String, enum: ['active', 'inactive'], default: 'active' },
}, { timestamps: true }));

exports.list = asyncHandler(async (req, res) => res.json({ success: true, plans: await Plan.find().sort('price') }));

exports.create = asyncHandler(async (req, res) => {
  const { data, error } = clean(req.body || {});
  if (error) return res.status(400).json({ success: false, message: error });
  res.status(201).json({ success: true, message: 'Plan created successfully', plan: await Plan.create(data) });
});

exports.update = asyncHandler(async (req, res) => {
  const { data, error } = clean(req.body || {});
  if (error) return res.status(400).json({ success: false, message: error });
  const old = await Plan.findById(req.params.id);
  if (!old) return res.status(404).json({ success: false, message: 'Plan not found' });
  const plan = await Plan.findByIdAndUpdate(req.params.id, data, { new: true, runValidators: true });
  // restaurants keep the plan by name, so a rename must follow
  if (old.name !== plan.name) await Restaurant.updateMany({ plan: old.name }, { plan: plan.name });
  res.json({ success: true, message: 'Plan updated successfully', plan });
});

exports.remove = asyncHandler(async (req, res) => {
  const plan = await Plan.findById(req.params.id);
  if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });
  const used = await Restaurant.countDocuments({ plan: plan.name });
  if (used) return res.status(400).json({ success: false, message: `${used} restaurant(s) use this plan. Deactivate it instead of deleting.` });
  await plan.deleteOne();
  res.json({ success: true, message: 'Plan deleted successfully' });
});