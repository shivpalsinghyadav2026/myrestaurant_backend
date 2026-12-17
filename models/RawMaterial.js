const mongoose = require('mongoose');

const rawMaterialSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  name: { type: String, required: true, trim: true },
  category: { type: String, required: true, trim: true },
  unit: { type: String, required: true, enum: ['kg', 'g', 'l', 'ml', 'pcs', 'box', 'packet'] },
  currentStock: { type: Number, required: true, min: 0, default: 0 },
  minStock: { type: Number, required: true, min: 0, default: 0 },
  costPerUnit: { type: Number, required: true, min: 0, default: 0 },
  supplier: { type: String, trim: true, default: '' },
  status: { type: String, enum: ['Active', 'Inactive'], default: 'Active' },
}, { timestamps: true });

rawMaterialSchema.index({ restaurantId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

module.exports = mongoose.model('RawMaterial', rawMaterialSchema);
