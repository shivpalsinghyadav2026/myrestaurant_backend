const mongoose = require('mongoose');

const orderTransactionSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
  requestId: { type: String, required: true, trim: true, minlength: 8, maxlength: 128 },
  kind: { type: String, enum: ['Payment', 'Refund'], required: true },
  amount: { type: Number, required: true, min: 0.01 },
  method: { type: String, enum: ['Cash', 'UPI', 'Card', 'Other'], required: true },
  reference: { type: String, default: '', trim: true, maxlength: 200 },
  reason: { type: String, default: '', trim: true, maxlength: 500 },
  performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
  .index({ restaurantId: 1, requestId: 1 }, { unique: true })
  .index({ restaurantId: 1, createdAt: -1 })
  .index({ restaurantId: 1, kind: 1, createdAt: -1 });

module.exports = mongoose.model('OrderTransaction', orderTransactionSchema);
