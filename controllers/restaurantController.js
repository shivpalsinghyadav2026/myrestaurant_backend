const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const Restaurant = require('../models/Restaurant');
const User = require('../models/User');
const Payment = require('../models/Payment');
const Counter = require('../models/Counter');
const Plan = require('../models/Plan');
const { DAY } = require('../utils/subscription');
const { generateLoginId, generatePassword, loginLink } = require('../utils/credentials');

const MODES = ['Online', 'Cash'];
const normalizePhone = (value) => {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('977') && digits.length === 13) digits = digits.slice(3);
  return digits;
};
const validNepalMobile = (phone) => /^9[78]\d{8}$/.test(phone);
const round2 = (n) => Math.round(n * 100) / 100;
const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);
const fail = (res, status, message) => res.status(status).json({ success: false, message });
const serverError = (res, error) =>
  error && error.code === 11000
    ? fail(res, 409, 'Email, phone or ID already registered')
    : res.status(500).json({ success: false, message: error.message });

// one ledger row (payment + invoice number)
async function recordPayment({ restaurant, type, plan, periodStart, periodEnd, amount, mode, reference, note, admin }) {
  const gstPercent = Number(process.env.GST_PERCENT || 0);
  const gstAmount = round2((amount * gstPercent) / 100);
  return Payment.create({
    invoiceNo: await Counter.nextCode('invoice', 'INV'),
    restaurant: restaurant._id, restaurantCode: restaurant.code, restaurantName: restaurant.restaurantName,
    ownerName: restaurant.ownerName, phone: restaurant.phone, email: restaurant.email, city: restaurant.city, gstNo: restaurant.gst,
    type, plan, periodStart, periodEnd, amount, gstPercent, gstAmount, total: round2(amount + gstAmount),
    mode, reference: String(reference || '').trim(), note: String(note || '').trim(), createdBy: admin ? admin._id : undefined,
  });
}

const credentials = (r, password, loginId = r.code) => ({
  loginId, password, link: loginLink(loginId), note: 'Shown only once. Give these to the customer.',
});

const createRestaurant = async (data) => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      return await Restaurant.create({ ...data, code: generateLoginId() });
    } catch (error) {
      const codeCollision = error && error.code === 11000 &&
        (error.keyPattern?.code || error.keyValue?.code);
      if (!codeCollision) throw error;
    }
  }
  throw new Error('Unable to generate a unique login ID');
};

// ADD RESTAURANT  -> server generates ID, temporary password, login link and expiry date
const addRestaurant = async (req, res) => {
  try {
    const b = req.body || {};
    const restaurantName = String(b.restaurantName || '').trim();
    const ownerName = String(b.ownerName || '').trim();
    const phone = normalizePhone(b.phone);
    const email = String(b.email || '').trim().toLowerCase();
    const city = String(b.city || '').trim();

    if (!restaurantName || !ownerName || !phone || !email || !city) return fail(res, 400, 'Please fill all required fields');
    if (!validNepalMobile(phone)) return fail(res, 400, 'Enter a valid Nepal mobile starting with 97 or 98, with or without +977.');
    if (!/^\S+@\S+\.\S+$/.test(email)) return fail(res, 400, 'Enter a valid email');

    const planDoc = await Plan.findOne({ name: b.plan, status: 'active' });
    if (!planDoc) return fail(res, 400, 'Please select an active plan');

    const paid = b.paymentReceived === true;
    if (paid && !MODES.includes(b.mode)) return fail(res, 400, 'Choose how the payment was made: Online or Cash');

    if (await Restaurant.exists({ $or: [{ email }, { phone }] })) return fail(res, 409, 'Email or phone already registered');

    const days = paid ? planDoc.validity : Number(process.env.TRIAL_DAYS || 7);
    const startDate = new Date();
    const expiryDate = new Date(startDate.getTime() + days * DAY);

    const restaurant = await createRestaurant({
      restaurantName, ownerName, phone, email, city, gst: String(b.gst || '').trim(),
      plan: planDoc.name, paymentReceived: paid, isActive: true, isTrial: !paid, startDate, expiryDate,
    });

    const password = generatePassword();
    let payment = null;
    try {
      await User.create({
        name: ownerName, username: restaurant.code.toLowerCase(), password: await bcrypt.hash(password, 10),
        role: 'owner', restaurant: restaurant._id, mustChangePassword: true,
      });
      if (paid) {
        const amount = b.amount !== undefined && b.amount !== '' ? Number(b.amount) : planDoc.price;
        if (!(amount >= 0)) throw new Error('Invalid amount');
        payment = await recordPayment({ restaurant, type: 'New', plan: planDoc.name, periodStart: startDate, periodEnd: expiryDate, amount, mode: b.mode, reference: b.reference, note: b.note, admin: req.superAdmin });
      }
    } catch (e) { // never leave a half-created restaurant behind
      await User.deleteMany({ restaurant: restaurant._id });
      await Restaurant.deleteOne({ _id: restaurant._id });
      throw e;
    }

    res.status(201).json({
      success: true,
      message: paid ? `Restaurant added. Access is active for ${days} days.` : `Restaurant added with a ${days}-day trial.`,
      restaurant, credentials: credentials(restaurant, password), payment,
    });
  } catch (error) {
    serverError(res, error);
  }
};

// GET ALL RESTAURANTS (each one carries status, daysLeft and expiryDate)
const getRestaurants = async (req, res) => {
  try {
    const restaurants = await Restaurant.find().sort({ createdAt: -1 });
    res.status(200).json({ success: true, total: restaurants.length, restaurants });
  } catch (error) {
    serverError(res, error);
  }
};

// GET SINGLE RESTAURANT (with its payment history)
const getRestaurantById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return fail(res, 400, 'Invalid restaurant ID');
    const restaurant = await Restaurant.findById(id);
    if (!restaurant) return fail(res, 404, 'Restaurant not found');
    const payments = await Payment.find({ restaurant: restaurant._id }).sort({ createdAt: -1 });
    res.status(200).json({ success: true, restaurant, payments });
  } catch (error) {
    serverError(res, error);
  }
};

// UPDATE DETAILS (plan and expiry change only through renew)
const updateRestaurant = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return fail(res, 400, 'Invalid restaurant ID');

    const restaurant = await Restaurant.findById(id);
    if (!restaurant) return fail(res, 404, 'Restaurant not found');

    const b = req.body || {};
    const next = {};
    ['restaurantName', 'ownerName', 'city', 'gst'].forEach((k) => { if (b[k] !== undefined) next[k] = String(b[k]).trim(); });
    if (b.phone !== undefined) next.phone = normalizePhone(b.phone);
    if (b.email !== undefined) next.email = String(b.email).trim().toLowerCase();

    for (const k of ['restaurantName', 'ownerName', 'city']) if (next[k] !== undefined && !next[k]) return fail(res, 400, `${k} cannot be empty`);
    if (next.phone !== undefined && !validNepalMobile(next.phone)) return fail(res, 400, 'Enter a valid Nepal mobile starting with 97 or 98, with or without +977.');
    if (next.email !== undefined && !/^\S+@\S+\.\S+$/.test(next.email)) return fail(res, 400, 'Enter a valid email');

    const dup = [];
    if (next.email) dup.push({ email: next.email });
    if (next.phone) dup.push({ phone: next.phone });
    if (dup.length && (await Restaurant.findOne({ _id: { $ne: id }, $or: dup }))) return fail(res, 409, 'Email or phone already used by another restaurant');

    Object.assign(restaurant, next);
    await restaurant.save();
    if (next.ownerName) await User.updateOne({ restaurant: restaurant._id, role: 'owner' }, { name: next.ownerName });

    res.status(200).json({ success: true, message: 'Restaurant updated successfully', restaurant });
  } catch (error) {
    serverError(res, error);
  }
};

// SUSPEND / ACTIVATE (stop before the expiry date, or start again)
const updateRestaurantStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { isActive, reason } = req.body || {};
    if (!isValidId(id)) return fail(res, 400, 'Invalid restaurant ID');
    if (typeof isActive !== 'boolean') return fail(res, 400, 'isActive must be true or false');

    const update = isActive
      ? { isActive: true, suspendReason: '', suspendedAt: null }
      : { isActive: false, suspendReason: String(reason || '').trim(), suspendedAt: new Date() };

    const restaurant = await Restaurant.findByIdAndUpdate(id, update, { new: true });
    if (!restaurant) return fail(res, 404, 'Restaurant not found');

    res.status(200).json({
      success: true,
      message: isActive ? 'Restaurant activated successfully' : 'Restaurant suspended successfully',
      restaurant,
    });
  } catch (error) {
    serverError(res, error);
  }
};

// RENEW  { plan?, days?, amount?, mode, reference?, note? }
const renewRestaurant = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return fail(res, 400, 'Invalid restaurant ID');
    const r = await Restaurant.findById(id);
    if (!r) return fail(res, 404, 'Restaurant not found');

    const b = req.body || {};
    const planDoc = await Plan.findOne({ name: b.plan || r.plan, status: 'active' });
    if (!planDoc) return fail(res, 400, 'This plan is not active. Choose an active plan');
    if (!MODES.includes(b.mode)) return fail(res, 400, 'Choose how the payment was made: Online or Cash');

    const days = b.days !== undefined && b.days !== '' ? Number(b.days) : planDoc.validity;
    const amount = b.amount !== undefined && b.amount !== '' ? Number(b.amount) : planDoc.price;
    if (!(days >= 1 && days <= 3650)) return fail(res, 400, 'Days must be between 1 and 3650');
    if (!(amount >= 0)) return fail(res, 400, 'Invalid amount');

    // still running -> new days go on top of the current expiry (nothing is lost); expired -> counts from today
    const base = new Date(Math.max(r.expiryDate ? new Date(r.expiryDate).getTime() : 0, Date.now()));
    const periodEnd = new Date(base.getTime() + days * DAY);

    const before = { plan: r.plan, expiryDate: r.expiryDate, isTrial: r.isTrial, paymentReceived: r.paymentReceived, renewalRequest: r.renewalRequest?.toObject?.() || r.renewalRequest };
    r.plan = planDoc.name; r.expiryDate = periodEnd; r.isTrial = false; r.paymentReceived = true;
    if (r.renewalRequest?.status === 'Pending') {
      r.renewalRequest.status = 'Reviewed';
      r.renewalRequest.reviewedAt = new Date();
      r.renewalRequest.reviewedBy = req.superAdmin?._id;
    }
    if (!r.startDate) r.startDate = base;
    await r.save();

    let payment;
    try {
      payment = await recordPayment({ restaurant: r, type: 'Renewal', plan: planDoc.name, periodStart: base, periodEnd, amount, mode: b.mode, reference: b.reference, note: b.note, admin: req.superAdmin });
    } catch (e) { // payment was not recorded -> take the extension back
      Object.assign(r, before);
      await r.save();
      throw e;
    }

    res.status(200).json({
      success: true,
      message: `Renewed until ${periodEnd.toLocaleDateString('en-IN')}`,
      restaurant: r, payment,
      warning: r.isActive === false ? 'This restaurant is still suspended. Activate it to let them log in.' : undefined,
    });
  } catch (error) {
    serverError(res, error);
  }
};

// NEW TEMPORARY PASSWORD + LINK (old password stops working). Used by the "Invite" button.
const resetRestaurantPassword = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return fail(res, 400, 'Invalid restaurant ID');
    const restaurant = await Restaurant.findById(id);
    if (!restaurant) return fail(res, 404, 'Restaurant not found');
    const owner = await User.findOne({ restaurant: restaurant._id, role: 'owner' });
    if (!owner) return fail(res, 404, 'Owner account not found');

    const password = generatePassword();
    owner.password = await bcrypt.hash(password, 10);
    owner.mustChangePassword = true;
    await owner.save();

    res.status(200).json({ success: true, message: 'New login details generated', restaurant, credentials: credentials(restaurant, password, owner.username) });
  } catch (error) {
    serverError(res, error);
  }
};

// DELETE (users are removed too; payment history stays in the ledger)
const deleteRestaurant = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return fail(res, 400, 'Invalid restaurant ID');
    const restaurant = await Restaurant.findByIdAndDelete(id);
    if (!restaurant) return fail(res, 404, 'Restaurant not found');
    await User.deleteMany({ restaurant: restaurant._id });
    res.status(200).json({ success: true, message: 'Restaurant deleted successfully' });
  } catch (error) {
    serverError(res, error);
  }
};

module.exports = {
  addRestaurant,
  getRestaurants,
  getRestaurantById,
  updateRestaurant,
  updateRestaurantStatus,
  renewRestaurant,
  resetRestaurantPassword,
  deleteRestaurant,
};
