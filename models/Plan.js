const mongoose = require('mongoose');

// A plan is only: name, price, how many days of access, features text, active/inactive.
// No limit on devices, staff or orders. Access depends only on the expiry date.
module.exports = mongoose.model('Plan', new mongoose.Schema({
  name: { type: String, required: true, unique: true, trim: true },
  price: { type: Number, required: true, min: 0 },
  validity: { type: Number, required: true, min: 1 },   // days of access
  features: { type: [String], default: [] },
  status: { type: String, enum: ['active', 'inactive'], default: 'active' },
}, { timestamps: true }));