const mongoose = require('mongoose');

const orderItemSchema = new mongoose.Schema({
  menuItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'Menu', required: true },
  name: { type: String, required: true, trim: true },
  category: { type: String, default: '', trim: true },
  quantity: { type: Number, required: true, min: 1 },
  unitPrice: { type: Number, required: true, min: 0 },
  lineSubtotal: { type: Number, required: true, min: 0 },
  note: { type: String, default: '', trim: true, maxlength: 500 },
  status: { type: String, enum: ['Pending', 'Preparing', 'Ready', 'Picked Up', 'Served', 'Cancelled'], default: 'Pending', index: true },
});

const statusHistorySchema = new mongoose.Schema({
  from: { type: String, default: null },
  to: { type: String, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  note: { type: String, default: '', maxlength: 500 },
  at: { type: Date, default: Date.now },
});

const orderSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  orderNumber: { type: String, required: true, trim: true },
  orderType: { type: String, enum: ['dine-in', 'takeaway'], required: true },
  tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', default: null },
  tableNumber: { type: String, default: '' },
  tableName: { type: String, default: '' },
  customerName: { type: String, default: '', trim: true, maxlength: 120 },
  customerPhone: { type: String, default: '', trim: true, maxlength: 30 },
  items: { type: [orderItemSchema], required: true, validate: [(items) => items.length > 0, 'Order must contain at least one item'] },
  subtotal: { type: Number, required: true, min: 0 },
  discountType: { type: String, enum: ['none', 'flat', 'percentage'], default: 'none' },
  discountValue: { type: Number, default: 0, min: 0 },
  discountAmount: { type: Number, default: 0, min: 0 },
  taxRate: { type: Number, required: true, min: 0, max: 100 },
  taxAmount: { type: Number, required: true, min: 0 },
  grandTotal: { type: Number, required: true, min: 0 },
  status: {
    type: String,
    enum: ['Pending', 'Confirmed', 'Preparing', 'Ready', 'Picked Up', 'Served', 'Completed', 'Cancelled'],
    default: 'Pending',
    index: true,
  },
  paymentStatus: {
    type: String,
    enum: ['Unpaid', 'Partial', 'Paid', 'Refunded'],
    default: 'Unpaid',
    index: true,
  },
  amountPaid: { type: Number, default: 0, min: 0 },
  amountRefunded: { type: Number, default: 0, min: 0 },
  creditCustomerId: { type: mongoose.Schema.Types.ObjectId, ref: 'CreditCustomer', default: null },
  creditSaleRecorded: { type: Boolean, default: false },
  settlementRequestId: { type: String, default: '', trim: true },
  billRequestedAt: { type: Date, default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  confirmedAt: Date,
  cancelReason: { type: String, default: '', maxlength: 500 },
  statusHistory: { type: [statusHistorySchema], default: [] },
}, { timestamps: true });

orderSchema.index({ restaurantId: 1, orderNumber: 1 }, { unique: true });
orderSchema.index({ restaurantId: 1, createdAt: -1 });
orderSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
orderSchema.index({ restaurantId: 1, paymentStatus: 1, createdAt: -1 });
orderSchema.index({ restaurantId: 1, tableId: 1, status: 1 });
orderSchema.index({ restaurantId: 1, 'items.status': 1, createdAt: -1 });

module.exports = mongoose.model('Order', orderSchema);
