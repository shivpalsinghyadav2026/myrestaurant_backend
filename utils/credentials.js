const crypto = require('crypto');

exports.generateLoginId = () => String(crypto.randomInt(1_000_000_000, 10_000_000_000));

exports.generatePassword = (length = 12) => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(length);
  let password = '';
  for (let i = 0; i < length; i += 1) password += chars[bytes[i] % chars.length];
  return password;
};

exports.loginLink = (loginId) => {
  const base = 'https://my-restaurant-fawn.vercel.app';
  return `${base}/?loginId=${encodeURIComponent(loginId)}`;
};
