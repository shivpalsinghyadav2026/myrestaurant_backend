const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Staff = require('../models/Staff');
const mongoose = require('mongoose');
const AuditLog = require('../models/AuditLog');

const restaurantRoles = new Set(['owner', 'manager', 'waiter', 'cashier', 'kitchen', 'staff']);

const authenticateRestaurantUser = async (req, res, next) => {
  const authorization = req.headers.authorization;
  const bearer = typeof authorization === 'string'
    ? authorization.match(/^Bearer\s+(.+)$/i)
    : null;

  if (!bearer) {
    return res.status(401).json({
      success: false,
      code: 'AUTH_REQUIRED',
      message: 'Please log in to continue.',
    });
  }

  let decoded;
  try {
    decoded = jwt.verify(bearer[1].trim(), process.env.JWT_SECRET);
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        code: 'SESSION_EXPIRED',
        message: 'Your session has expired. Please log in again.',
      });
    }
    if (error.name === 'JsonWebTokenError' || error.name === 'NotBeforeError') {
      return res.status(401).json({
        success: false,
        code: 'INVALID_TOKEN',
        message: 'Your login session is invalid. Please log in again.',
      });
    }
    return next(error);
  }

  if (!decoded || typeof decoded !== 'object' || !decoded.id || !decoded.role) {
    return res.status(401).json({
      success: false,
      code: 'INVALID_TOKEN',
      message: 'Your login session is invalid. Please log in again.',
    });
  }

  if (!restaurantRoles.has(decoded.role)) {
    return res.status(403).json({
      success: false,
      code: 'FORBIDDEN',
      message: 'This account does not have restaurant staff access.',
    });
  }

  try {
    let user = await User.findById(decoded.id);
    let accountType = 'user';
    if (!user) {
      user = await Staff.findById(decoded.id || decoded.userId).select('+passwordHash');
      accountType = 'staff';
    }
    if (!user) {
      return res.status(401).json({
        success: false,
        code: 'ACCOUNT_NOT_FOUND',
        message: 'Your account could not be verified. Please log in again.',
      });
    }

    // Older owner tokens may omit restaurant; all resource queries use the DB user record.
    const restaurantId = accountType === 'staff' ? user.restaurantId : user.restaurant;
    if (
      user.role !== decoded.role ||
      ((decoded.restaurant || decoded.restaurantId) && String(restaurantId) !== String(decoded.restaurant || decoded.restaurantId))
    ) {
      return res.status(401).json({
        success: false,
        code: 'SESSION_MISMATCH',
        message: 'Your login session no longer matches this account. Please log in again.',
      });
    }

    req.user = user;
    req.accountType = accountType;
    if (accountType === 'staff') req.user.restaurant = user.restaurantId;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const restaurant = restaurantId;
      const actorId = user._id;
      const actorName = user.fullName || user.name || user.username || '';
      const actorRole = user.role;
      res.once('finish', () => {
        if (res.statusCode < 200 || res.statusCode >= 300 || mongoose.connection.readyState !== 1 || !req.route?.path) return;
        AuditLog.create({
          restaurantId: restaurant,
          actorId,
          actorName,
          actorRole,
          method: req.method,
          resource: `${req.baseUrl}${req.route.path}`,
          statusCode: res.statusCode,
        }).catch(() => {});
      });
    }
    return next();
  } catch (error) {
    return next(error);
  }
};

exports.authenticateRestaurantUser = authenticateRestaurantUser;
exports.protectUser = (req, res, next) => authenticateRestaurantUser(req, res, (error) => {
  if (error) return next(error);
  if (req.user.role !== 'owner') {
    return res.status(403).json({
      success: false,
      code: 'FORBIDDEN',
      message: 'This account does not have restaurant owner access.',
    });
  }
  return next();
});

exports.protectOwner = (req, res, next) => {
  if (!req.user || req.accountType !== 'user' || req.user.role !== 'owner') {
    return res.status(403).json({
      success: false,
      code: 'FORBIDDEN',
      message: 'Only the restaurant owner can perform this action.',
    });
  }
  return next();
};
