const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Restaurant = require('../models/Restaurant');
const { accessCheck } = require('../utils/subscription');
const asyncHandler = require('../middleware/asyncHandler');

const clean = (user) => ({
  id: user._id,
  name: user.name,
  username: user.username,
  role: user.role,
  restaurant: user.restaurant,
  mustChangePassword: user.mustChangePassword === true,
});

exports.login = async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ message: 'Username and password are required' });

    const user = await User.findOne({ username: String(username).toLowerCase().trim() });
    if (!user || !(await bcrypt.compare(String(password), user.password)))
      return res.status(401).json({ message: 'Wrong username or password' });

    const restaurant = await Restaurant.findById(user.restaurant);
    const denied = accessCheck(restaurant);
    if (denied) return res.status(403).json({ message: denied.message, code: denied.code });

    const token = jwt.sign(
      { id: user._id, restaurant: user.restaurant, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );
    res.json({ token, user: clean(user) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.profile = asyncHandler(async (req, res) => {
  const restaurant = await Restaurant.findById(req.user.restaurant);
  if (!restaurant)
    return res.status(404).json({ success: false, message: 'Restaurant profile not found' });

  res.json({
    success: true,
    user: {
      ...clean(req.user),
      createdAt: req.user.createdAt,
      updatedAt: req.user.updatedAt,
    },
    restaurant: {
      id: restaurant._id,
      code: restaurant.code,
      restaurantName: restaurant.restaurantName,
      ownerName: restaurant.ownerName,
      phone: restaurant.phone,
      email: restaurant.email,
      city: restaurant.city,
      gst: restaurant.gst,
      plan: restaurant.plan,
      paymentReceived: restaurant.paymentReceived,
      isActive: restaurant.isActive,
      isTrial: restaurant.isTrial,
      startDate: restaurant.startDate,
      expiryDate: restaurant.expiryDate,
      suspendReason: restaurant.suspendReason,
      suspendedAt: restaurant.suspendedAt,
      status: restaurant.status,
      daysLeft: restaurant.daysLeft,
      createdAt: restaurant.createdAt,
      updatedAt: restaurant.updatedAt,
    },
  });
});

exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword)
      return res.status(400).json({ message: 'Current password and new password are required' });

    const current = String(currentPassword);
    const next = String(newPassword);
    if (next.length < 8)
      return res.status(400).json({ message: 'New password must be at least 8 characters' });
    if (current === next)
      return res.status(400).json({ message: 'New password must be different from current password' });
    if (!(await bcrypt.compare(current, req.user.password)))
      return res.status(401).json({ message: 'Current password is incorrect' });

    req.user.password = await bcrypt.hash(next, 10);
    req.user.mustChangePassword = false;
    await req.user.save();

    res.json({
      success: true,
      message: 'Password changed successfully',
      user: clean(req.user),
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
