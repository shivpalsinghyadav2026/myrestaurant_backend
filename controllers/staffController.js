const mongoose = require('mongoose');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const Staff = require('../models/Staff');
const StaffAttendance = require('../models/StaffAttendance');
const asyncHandler = require('../middleware/asyncHandler');

const normalizePhone = (value) => {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('977') && digits.length === 13) digits = digits.slice(3);
  return digits;
};

const validNepalMobile = (phone) => /^(?:96[12]|97[02456]|98[0124568])\d{7}$/.test(phone);
const validName = (name) => /^[\p{L}\p{M}][\p{L}\p{M}\s.'’\-]*$/u.test(String(name || '').trim());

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
  canApplyDiscount: staff.canApplyDiscount === true,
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
  if (!validNepalMobile(normalized)) return null;
  return normalized;
};

const currentNepalDate = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
};
const validDateKey = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
};

exports.directory = asyncHandler(async (req, res) => {
  if (req.user.role !== 'owner' && !(req.user.role === 'manager' && (req.user.modulePermissions || []).includes('staff'))) {
    return res.status(403).json({ success: false, message: 'Staff directory access is not assigned to this account.' });
  }
  const staff = await Staff.find({ restaurantId: req.user.restaurant, status: 'Active' })
    .select('fullName employeeId phone email shift role status')
    .sort({ fullName: 1 });
  res.json({ success: true, staff: staff.map((member) => ({ id: member._id, _id: member._id, fullName: member.fullName, employeeId: member.employeeId, phone: member.phone, email: member.email, shift: member.shift, role: member.role, status: member.status })) });
});

exports.attendance = asyncHandler(async (req, res) => {
  const dateKey = req.query.date || currentNepalDate();
  if (!validDateKey(dateKey)) {
    return res.status(400).json({ success: false, message: 'Attendance date must use YYYY-MM-DD.' });
  }
  const [staff, records] = await Promise.all([
    Staff.find({ restaurantId: req.user.restaurant, status: 'Active' }).select('fullName employeeId role shift status').sort({ fullName: 1 }),
    StaffAttendance.find({ restaurantId: req.user.restaurant, dateKey }),
  ]);
  const byStaff = new Map(records.map((record) => [String(record.staffId), record]));
  res.json({ success: true, date: dateKey, attendance: staff.map((member) => {
    const record = byStaff.get(String(member._id));
    return { staffId: member._id, fullName: member.fullName, employeeId: member.employeeId, role: member.role, shift: member.shift, status: record?.status || '', markedAt: record?.updatedAt || null };
  }) });
});

exports.markAttendance = asyncHandler(async (req, res) => {
  const { staffId, date, status } = req.body || {};
  const dateKey = date || currentNepalDate();
  if (!mongoose.isValidObjectId(staffId)) return res.status(400).json({ success: false, message: 'Select a valid staff member.' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || dateKey !== currentNepalDate()) return res.status(400).json({ success: false, message: 'Attendance can only be marked for today in Nepal time.' });
  if (!['Present', 'Absent', 'On leave'].includes(status)) return res.status(400).json({ success: false, message: 'Select Present, Absent or On leave.' });
  const staff = await Staff.findOne({ _id: staffId, restaurantId: req.user.restaurant, status: 'Active' });
  if (!staff) return res.status(404).json({ success: false, message: 'Active staff member not found.' });
  const record = await StaffAttendance.findOneAndUpdate(
    { restaurantId: req.user.restaurant, staffId, dateKey },
    { $set: { status, markedBy: req.user._id } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  );
  res.json({ success: true, attendance: record });
});

exports.create = asyncHandler(async (req, res) => {
  const phone = validatePhone(req.body.phone);
  if (!phone) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Nepal mobile number.' });
  if (!validName(req.body.fullName)) return res.status(400).json({ success: false, message: 'Enter a valid name using letters only.' });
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
    if (!phone) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Nepal mobile number.' });
    staff.phone = phone;
    staff.loginId = phone;
  }
  const fields = {
    fullName: req.body.fullName, employeeId: req.body.employeeId, email: req.body.email,
    homeAddress: req.body.homeAddress, joiningDate: req.body.joiningDate,
    monthlySalary: req.body.monthlySalary, shift: req.body.shift, status: req.body.status,
    attendance: req.body.attendance, role: req.body.role,
  };
  if (fields.fullName !== undefined && !validName(fields.fullName)) {
    return res.status(400).json({ success: false, message: 'Enter a valid name using letters only.' });
  }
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
