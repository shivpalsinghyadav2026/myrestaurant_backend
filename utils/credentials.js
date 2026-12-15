const crypto = require('crypto');

exports.generatePassword = (length = 12) => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(length);
  let password = '';
  for (let i = 0; i < length; i += 1) password += chars[bytes[i] % chars.length];
  return password;
};

exports.loginLink = (loginId) => {
  const base = (process.env.LOGIN_URL || process.env.FRONTEND_URL || 'http://localhost:5173/login').replace(/\/+$/, '');
  return `${base}?loginId=${encodeURIComponent(loginId)}`;
};
