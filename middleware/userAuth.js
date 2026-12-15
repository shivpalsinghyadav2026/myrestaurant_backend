const jwt = require('jsonwebtoken');
const User = require('../models/User');

exports.protectUser = async (req, res, next) => {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.role !== 'owner') return res.status(403).json({ message: 'Admin access only' });

    const user = await User.findById(decoded.id);
    if (!user || user.role !== 'owner') return res.status(401).json({ message: 'Please log in again' });

    req.user = user;
    next();
  } catch (error) {
    res.status(401).json({ message: 'Please log in again' });
  }
};
