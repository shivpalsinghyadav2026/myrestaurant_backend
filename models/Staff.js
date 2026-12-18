const mongoose = require('mongoose');

const staffSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  fullName: { type: String, required: true, trim: true, match: /^[\p{L}\p{M}][\p{L}\p{M}\s.'’\-]*$/u },
  employeeId: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  email: { type: String, required: true, trim: true, lowercase: true },
  homeAddress: { type: String, required: true, trim: true },
  joiningDate: { type: Date, required: true },
  monthlySalary: { type: Number, required: true, min: 0 },
  shift: { type: String, required: true, enum: ['Morning', 'Evening', 'Night'] },
  status: { type: String, required: true, enum: ['Active', 'Inactive'], default: 'Active' },
  attendance: { type: String, enum: ['Present', 'Absent', 'On leave'], default: 'Present' },
  role: { type: String, required: true, enum: ['manager', 'cashier', 'waiter', 'kitchen'] },
  loginId: { type: String, required: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  mustChangePassword: { type: Boolean, default: true },
  modulePermissions: { type: [String], default: [] },
  canApplyDiscount: { type: Boolean, default: false },
}, { timestamps: true });

staffSchema.index({ restaurantId: 1, loginId: 1 }, { unique: true });
staffSchema.index({ restaurantId: 1, employeeId: 1 }, { unique: true });

module.exports = mongoose.model('Staff', staffSchema);
