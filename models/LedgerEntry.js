const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'CreditCustomer', required: true, index: true },
  type: { type: String, enum: ['CREDIT_SALE', 'PAYMENT', 'ADJUSTMENT', 'WRITE_OFF'], required: true },
  amount: { type: Number, required: true },
  balanceAfter: { type: Number, required: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  billId: { type: String, default: '' },
  paymentMode: { type: String, enum: ['cash', 'UPI', 'card', 'bank', ''], default: '' },
  requestKey: { type: String, trim: true, default: '', maxlength: 128 },
  note: { type: String, trim: true, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, required: true },
  createdByRole: { type: String, required: true },
  date: { type: Date, default: Date.now, index: true },
}, { timestamps: true });
schema.index(
  { restaurantId: 1, billId: 1 },
  { unique: true, partialFilterExpression: { billId: { $type: 'string', $ne: '' } } }
);
schema.index({ restaurantId: 1, requestKey: 1 });
module.exports = mongoose.model('LedgerEntry', schema);
