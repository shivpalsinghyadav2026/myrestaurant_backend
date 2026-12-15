const DAY = 86400000;
exports.DAY = DAY;

const expiry = (r) => (r && r.expiryDate ? new Date(r.expiryDate).getTime() : 0); // no expiry date = no access

exports.statusOf = (r, now = Date.now()) => {
  if (r.isActive === false) return 'Suspended';
  const left = expiry(r) - now;
  if (left <= 0) return 'Expired';
  if (left <= 7 * DAY) return 'Expiring';
  return 'Active';
};

exports.daysLeft = (r, now = Date.now()) => Math.max(0, Math.ceil((expiry(r) - now) / DAY));

// returns null when the restaurant may use the system, otherwise the reason
exports.accessCheck = (r, now = Date.now()) => {
  if (!r) return { code: 'NO_RESTAURANT', message: 'Restaurant account not found.' };
  if (r.isActive === false) return { code: 'SUSPENDED', message: 'This account has been suspended. Please contact support.' };
  if (expiry(r) <= now) return { code: 'EXPIRED', message: 'Your subscription has expired. Please contact support to renew.' };
  return null;
};