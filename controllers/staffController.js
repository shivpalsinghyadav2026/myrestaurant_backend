const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const Staff = require('../models/Staff');
const asyncHandler = require('../middleware/asyncHandler');

const normalizePhone = (value) => {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
  return digits;
};

const publicStaff = (staff) => ({
  id: staff._id,
  _id: staff._id,
  restaurantId: staff.restaurantId,
  fullName: staff.fullName,
  name: staff.fullName,
  employeeId: staff.employeeId,
  phone: staff.phone,
  loginId: staff.loginId,
  email: staff.email,
  homeAddress: staff.homeAddress,
  address: staff.homeAddress,
  joiningDate: staff.joiningDate,
  monthlySalary: staff.monthlySalary,
  salary: staff.monthlySalary,
  shift: staff.shift,
  status: staff.status,
  attendance: staff.attendance,
  role: staff.role,
  mustChangePassword: staff.mustChangePassword === true,
  modulePermissions: Array.isArray(staff.modulePermissions) ? staff.modulePermissions : [],
});

const generatePassword = () => {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = letters + digits;
  let password = letters[crypto.randomInt(letters.length)] + digits[crypto.randomInt(digits.length)];
  while (password.length < 10) password += all[crypto.randomInt(all.length)];
  return password.split('').sort(() => crypto.randomInt(3) - 1).join('');
};

const uniquePassword = async () => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const password = generatePassword();
    const existing = await Staff.find({ passwordHash: { $exists: true } }).select('+passwordHash');
    let used = false;
    for (const staff of existing) {
      if (staff.passwordHash && await bcrypt.compare(password, staff.passwordHash)) used = true;
    }
    if (!used) return password;
  }
  throw new Error('Could not generate a unique password. Please try again.');
};

const validatePhone = (phone) => {
  const normalized = normalizePhone(phone);
  if (!/^\d{10}$/.test(normalized)) return null;
  return normalized;
};

exports.create = asyncHandler(async (req, res) => {
  const phone = validatePhone(req.body.phone);
  if (!phone) return res.status(400).json({ success: false, message: 'Phone number must be 10 digits.' });
  const required = ['fullName', 'employeeId', 'email', 'homeAddress', 'joiningDate', 'monthlySalary', 'shift', 'role'];
  if (required.some((key) => req.body[key] === undefined || req.body[key] === '')) {
    return res.status(400).json({ success: false, message: 'Please complete all required fields.' });
  }
  const password = await uniquePassword();
  try {
    const staff = await Staff.create({
      restaurantId: req.user.restaurant,
      fullName: req.body.fullName,
      employeeId: req.body.employeeId,
      phone,
      email: req.body.email,
      homeAddress: req.body.homeAddress,
      joiningDate: req.body.joiningDate,
      monthlySalary: req.body.monthlySalary,
      shift: req.body.shift,
      status: req.body.status || 'Active',
      attendance: req.body.attendance || 'Present',
      role: req.body.role,
      loginId: phone,
      passwordHash: await bcrypt.hash(password, 10),
      mustChangePassword: true,
    });
    res.status(201).json({ success: true, staff: publicStaff(staff), generatedPassword: password });
  } catch (error) {
    if (error.code === 11000) {
      const duplicate = String(error.keyPattern?.loginId ? 'This mobile number is already registered.' : error.keyPattern?.employeeId ? 'This employee ID is already registered.' : 'This staff already exists.');
      return res.status(409).json({ success: false, message: duplicate });
    }
    throw error;
  }
});

exports.list = asyncHandler(async (req, res) => {
  const filter = { restaurantId: req.user.restaurant };
  if (req.query.role && req.query.role !== 'All') filter.role = req.query.role.toLowerCase();
  if (req.query.search) {
    const term = String(req.query.search).trim();
    filter.$or = [
      { fullName: { $regex: term, $options: 'i' } },
      { employeeId: { $regex: term, $options: 'i' } },
      { phone: { $regex: term, $options: 'i' } },
      { email: { $regex: term, $options: 'i' } },
    ];
  }
  const staff = await Staff.find(filter).sort({ createdAt: -1 });
  res.json({ success: true, staff: staff.map(publicStaff) });
});

exports.one = asyncHandler(async (req, res) => {
  const staff = await Staff.findOne({ _id: req.params.id, restaurantId: req.user.restaurant });
  if (!staff) return res.status(404).json({ success: false, message: 'Staff member not found.' });
  res.json({ success: true, staff: publicStaff(staff) });
});

exports.update = asyncHandler(async (req, res) => {
  const staff = await Staff.findOne({ _id: req.params.id, restaurantId: req.user.restaurant });
  if (!staff) return res.status(404).json({ success: false, message: 'Staff member not found.' });
  if (req.body.phone !== undefined) {
    const phone = validatePhone(req.body.phone);
    if (!phone) return res.status(400).json({ success: false, message: 'Phone number must be 10 digits.' });
    staff.phone = phone;
    staff.loginId = phone;
  }
  const fields = {
    fullName: req.body.fullName, employeeId: req.body.employeeId, email: req.body.email,
    homeAddress: req.body.homeAddress, joiningDate: req.body.joiningDate,
    monthlySalary: req.body.monthlySalary, shift: req.body.shift, status: req.body.status,
    attendance: req.body.attendance, role: req.body.role,
  };
  Object.entries(fields).forEach(([key, value]) => { if (value !== undefined) staff[key] = value; });
  try { await staff.save(); } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'This mobile number or employee ID is already registered.' });
    throw error;
  }
  res.json({ success: true, staff: publicStaff(staff) });
});

exports.status = asyncHandler(async (req, res) => {
  const staff = await Staff.findOne({ _id: req.params.id, restaurantId: req.user.restaurant });
  if (!staff) return res.status(404).json({ success: false, message: 'Staff member not found.' });
  if (!['Active', 'Inactive'].includes(req.body.status)) return res.status(400).json({ success: false, message: 'Status must be Active or Inactive.' });
  staff.status = req.body.status;
  await staff.save();
  res.json({ success: true, staff: publicStaff(staff) });
});

exports.modulePermissions = asyncHandler(async (req, res) => {
  const staff = await Staff.findOne({ _id: req.params.id, restaurantId: req.user.restaurant });
  if (!staff) return res.status(404).json({ success: false, message: 'Staff member not found.' });
  if (staff.role !== 'manager') return res.status(400).json({ success: false, message: 'Module access can only be assigned to a Manager.' });
  if (!Array.isArray(req.body.modulePermissions)) {
    return res.status(400).json({ success: false, message: 'modulePermissions must be an array.' });
  }
  const allowed = ['orders', 'tables', 'billing', 'kitchen', 'inventory', 'ledger', 'expenses', 'staff', 'reports'];
  if (req.body.modulePermissions.some((permission) => !allowed.includes(permission))) {
    return res.status(400).json({ success: false, message: 'One or more selected modules are invalid.' });
  }
  staff.modulePermissions = [...new Set(req.body.modulePermissions)];
  await staff.save();
  res.json({ success: true, staff: publicStaff(staff) });
});

exports.resetPassword = asyncHandler(async (req, res) => {
  const staff = await Staff.findOne({ _id: req.params.id, restaurantId: req.user.restaurant }).select('+passwordHash');
  if (!staff) return res.status(404).json({ success: false, message: 'Staff member not found.' });
  let password = await uniquePassword();
  while (await bcrypt.compare(password, staff.passwordHash)) password = await uniquePassword();
  staff.passwordHash = await bcrypt.hash(password, 10);
  staff.mustChangePassword = true;
  await staff.save();
  res.json({ success: true, staff: publicStaff(staff), generatedPassword: password });
});

exports.remove = asyncHandler(async (req, res) => {
  const staff = await Staff.findOneAndDelete({ _id: req.params.id, restaurantId: req.user.restaurant });
  if (!staff) return res.status(404).json({ success: false, message: 'Staff member not found.' });
  res.json({ success: true, message: 'Staff member deleted.' });
});
