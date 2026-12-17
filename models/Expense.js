const mongoose = require('mongoose');

const expenseSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  date: { type: Date, required: true, default: Date.now },
  type: { type: String, enum: ['EXPENSE', 'PURCHASE'], default: 'EXPENSE' },
  category: { type: String, required: true, trim: true },
  title: { type: String, required: true, trim: true },
  amount: { type: Number, required: true, min: 0 },
  paymentMode: { type: String, enum: ['cash', 'UPI', 'card', 'bank'], default: 'cash' },
  vendor: { type: String, trim: true, default: '' },
  note: { type: String, trim: true, default: '' },
  linkedMaterialId: { type: mongoose.Schema.Types.ObjectId, ref: 'RawMaterial', default: null },
  purchaseQuantity: { type: Number, min: 0, default: 0 },
  inventoryEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'StockEntry', default: null },
  status: { type: String, enum: ['Active', 'Deleted'], default: 'Active' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, required: true },
  createdByRole: { type: String, required: true },
}, { timestamps: true });

expenseSchema.index({ restaurantId: 1, date: -1 });
expenseSchema.index({ restaurantId: 1, category: 1, date: -1 });
module.exports = mongoose.model('Expense', expenseSchema);
