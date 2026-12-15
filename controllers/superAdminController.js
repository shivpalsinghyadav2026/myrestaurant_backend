const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const SuperAdmin = require('../models/SuperAdmin');
const asyncHandler = require('../middleware/asyncHandler');

const clean = (a) => ({ id: a._id, name: a.name, username: a.username, role: 'superadmin' });

exports.login = asyncHandler(async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ message: 'Username and password are required' });

  const admin = await SuperAdmin.findOne({ username: String(username).toLowerCase().trim() });
  // same message for wrong username and wrong password
  if (!admin || !admin.active || !(await bcrypt.compare(String(password), admin.password)))
    return res.status(401).json({ message: 'Wrong username or password' });

  admin.lastLoginAt = new Date();
  await admin.save();

  const token = jwt.sign({ id: admin._id, role: 'superadmin' }, process.env.JWT_SECRET, { expiresIn: '8h' });
  res.json({ token, user: clean(admin) });
});

exports.me = (req, res) => res.json(clean(req.superAdmin));

exports.changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword)
    return res.status(400).json({ message: 'Current password and new password are required' });

  const current = String(currentPassword);
  const next = String(newPassword);
  if (next.length < 8)
    return res.status(400).json({ message: 'New password must be at least 8 characters' });
  if (current === next)
    return res.status(400).json({ message: 'New password must be different from current password' });
  if (!(await bcrypt.compare(current, req.superAdmin.password)))
    return res.status(401).json({ message: 'Current password is incorrect' });

  req.superAdmin.password = await bcrypt.hash(next, 10);
  await req.superAdmin.save();

  res.json({ success: true, message: 'Password changed successfully' });
});