const mongoose = require('mongoose');

const stockEntrySchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  materialId: { type: mongoose.Schema.Types.ObjectId, ref: 'RawMaterial', required: true, index: true },
  type: { type: String, required: true, enum: ['IN', 'OUT', 'ADJUST', 'WASTAGE', 'SALE_USAGE'] },
  quantity: { type: Number, required: true },
  unitCost: { type: Number, required: true, min: 0, default: 0 },
  totalCost: { type: Number, required: true, min: 0, default: 0 },
  balanceAfter: { type: Number, required: true },
  note: { type: String, trim: true, default: '' },
  reason: { type: String, trim: true, default: '' },
  referenceId: { type: String, trim: true, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, required: true },
  createdByRole: { type: String, required: true },
  date: { type: Date, default: Date.now, index: true },
}, { timestamps: true });

module.exports = mongoose.model('StockEntry', stockEntrySchema);
