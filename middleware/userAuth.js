const jwt = require('jsonwebtoken');
const User = require('../models/User');

exports.protectUser = async (req, res, next) => {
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

  if (decoded.role !== 'owner') {
    return res.status(403).json({
      success: false,
      code: 'FORBIDDEN',
      message: 'This account does not have restaurant owner access.',
    });
  }

  try {
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(401).json({
        success: false,
        code: 'ACCOUNT_NOT_FOUND',
        message: 'Your account could not be verified. Please log in again.',
      });
    }

    // Older owner tokens may omit restaurant; all resource queries use the DB user record.
    if (
      user.role !== decoded.role ||
      (decoded.restaurant && String(user.restaurant) !== String(decoded.restaurant))
    ) {
      return res.status(401).json({
        success: false,
        code: 'SESSION_MISMATCH',
        message: 'Your login session no longer matches this account. Please log in again.',
      });
    }

    req.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
};
