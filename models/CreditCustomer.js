const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  name: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  address: { type: String, trim: true, default: '' },
  creditLimit: { type: Number, min: 0, default: null },
  totalDue: { type: Number, min: 0, default: 0 },
  status: { type: String, enum: ['Active', 'Inactive'], default: 'Active' },
}, { timestamps: true });
schema.index({ restaurantId: 1, phone: 1 }, { unique: true });
module.exports = mongoose.model('CreditCustomer', schema);
