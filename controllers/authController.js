const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Restaurant = require('../models/Restaurant');
const { accessCheck } = require('../utils/subscription');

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
