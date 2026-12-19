const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Staff = require('../models/Staff');
const Restaurant = require('../models/Restaurant');
const Payment = require('../models/Payment');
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
    const { username, loginId, password } = req.body || {};
    let identifier = String(loginId || username || '').replace(/\D/g, '');
    if (identifier.startsWith('977') && identifier.length === 13) identifier = identifier.slice(3);
    if (!identifier || !password) return res.status(400).json({ message: 'Invalid ID or password' });

    let staff = null;
    let user;
    if (loginId) {
      staff = await Staff.findOne({ loginId: identifier }).select('+passwordHash');
      if (staff) {
        if (staff.status !== 'Active') return res.status(403).json({ message: 'Invalid ID or password', code: 'STAFF_INACTIVE' });
        user = staff;
      }
    }
    if (!user) {
      user = await User.findOne({
        $or: [
          { username: String(loginId || username || '').toLowerCase().trim() },
          { username: identifier },
        ],
      });
    }

    if (!user) return res.status(401).json({ message: 'Invalid ID or password' });
    const hash = staff ? staff.passwordHash : user.password;
    if (!(await bcrypt.compare(String(password), hash)))
      return res.status(401).json({ message: 'Invalid ID or password' });

    const restaurantId = staff ? staff.restaurantId : user.restaurant;
    const role = staff ? staff.role : user.role;
    const restaurant = await Restaurant.findById(restaurantId);
    const denied = accessCheck(restaurant);
    if (denied) return res.status(403).json({ message: denied.message, code: denied.code });

    const token = jwt.sign(
      { id: user._id, userId: user._id, restaurant: restaurantId, restaurantId, role },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );
    res.json({
      token,
      user: staff ? {
        id: staff._id,
        name: staff.fullName,
        username: staff.loginId,
        role: staff.role,
        restaurant: staff.restaurantId,
        mustChangePassword: staff.mustChangePassword === true,
        modulePermissions: Array.isArray(staff.modulePermissions) ? staff.modulePermissions : [],
      } : clean(user),
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.profile = asyncHandler(async (req, res) => {
  const restaurantId = req.accountType === 'staff' ? req.user.restaurantId : req.user.restaurant;
  const restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant)
    return res.status(404).json({ success: false, message: 'Restaurant profile not found' });

  const payments = req.user.role === 'owner'
    ? await Payment.find({ restaurant: restaurant._id })
      .sort({ createdAt: -1 })
      .limit(20)
      .select('invoiceNo type plan periodStart periodEnd amount gstAmount total mode reference note createdAt')
    : [];

  const profileUser = req.accountType === 'staff'
    ? {
        id: req.user._id,
        name: req.user.fullName,
        username: req.user.loginId,
        role: req.user.role,
        restaurant: req.user.restaurantId,
        mustChangePassword: req.user.mustChangePassword === true,
        modulePermissions: Array.isArray(req.user.modulePermissions) ? req.user.modulePermissions : [],
        createdAt: req.user.createdAt,
        updatedAt: req.user.updatedAt,
      }
    : {
        ...clean(req.user),
        createdAt: req.user.createdAt,
        updatedAt: req.user.updatedAt,
      };

  res.json({
    success: true,
    user: profileUser,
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
      renewalRequest: restaurant.renewalRequest,
      payments,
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
    const hash = req.accountType === 'staff' ? req.user.passwordHash : req.user.password;
    if (!(await bcrypt.compare(current, hash)))
      return res.status(401).json({ message: 'Current password is incorrect' });

    if (req.accountType === 'staff') req.user.passwordHash = await bcrypt.hash(next, 10);
    else req.user.password = await bcrypt.hash(next, 10);
    req.user.mustChangePassword = false;
    await req.user.save();

    res.json({
      success: true,
      message: 'Password changed successfully',
      user: req.accountType === 'staff'
        ? { id: req.user._id, name: req.user.fullName, username: req.user.loginId, role: req.user.role, restaurant: req.user.restaurantId, mustChangePassword: false, modulePermissions: Array.isArray(req.user.modulePermissions) ? req.user.modulePermissions : [] }
        : clean(req.user),
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
