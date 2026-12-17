const attempts = new Map();

module.exports = (req, res, next) => {
  const key = String(req.ip || 'unknown');
  const now = Date.now();
  const entry = attempts.get(key);
  const active = entry && entry.resetAt > now ? entry : { count: 0, resetAt: now + 15 * 60 * 1000 };

  if (active.resetAt <= now) active.count = 0;
  active.count += 1;
  attempts.set(key, active);

  if (active.count > 20) {
    return res.status(429).json({ success: false, message: 'Too many login attempts. Please try again later.' });
  }
  return next();
};
