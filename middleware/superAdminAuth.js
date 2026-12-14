const jwt = require('jsonwebtoken');
const SuperAdmin = require('../models/SuperAdmin');

// Only a token issued by /api/superadmin/login passes (it carries role: 'superadmin').
// Staff tokens (owner, manager, ...) are rejected here.
exports.protectSuperAdmin = async (req, res, next) => {
  try {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.role !== 'superadmin') return res.status(403).json({ message: 'Superadmin access only' });
    const admin = await SuperAdmin.findById(decoded.id);
    if (!admin || !admin.active) return res.status(401).json({ message: 'Account disabled or not found' });
    req.superAdmin = admin;
    next();
  } catch (e) {
    res.status(401).json({ message: 'Please log in again' });
  }
};