const Plan = require('../models/Plan');
const Restaurant = require('../models/Restaurant');
const asyncHandler = require('../middleware/asyncHandler');

const num = (v) => (v === '' || v === undefined || v === null ? NaN : Number(v));

const clean = (b) => {
  const name = String(b.name || '').trim();
  const price = num(b.price);
  const validity = num(b.validity);
  if (!name) return { error: 'Plan name is required' };
  if (!Number.isFinite(price) || price < 0) return { error: 'Invalid price' };
  if (!Number.isInteger(validity) || validity < 1) return { error: 'Invalid validity' };
  if (b.status !== undefined && !['active', 'inactive'].includes(b.status))
    return { error: 'Invalid plan status' };
  if (b.features !== undefined && (!Array.isArray(b.features) || !b.features.every((f) => typeof f === 'string')))
    return { error: 'Features must be an array of strings' };

  return {
    data: {
      name,
      price,
      validity,
      features: b.features === undefined ? [] : b.features,
      status: b.status || 'active',
    },
  };
};

exports.getById = asyncHandler(async (req, res) => {
  const plan = await Plan.findById(req.params.id);
  if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });
  res.json({ success: true, plan });
});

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