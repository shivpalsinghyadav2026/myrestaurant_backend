const mongoose = require('mongoose');

module.exports = mongoose.model('User', new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true },
  role: {
    type: String,
    enum: ['owner', 'manager', 'waiter', 'cashier', 'kitchen', 'staff'],
    default: 'owner',
  },
  restaurant: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  orderPermissions: {
    canApplyDiscount: { type: Boolean, default: false },
  },
  mustChangePassword: { type: Boolean, default: false },
}, { timestamps: true }));
