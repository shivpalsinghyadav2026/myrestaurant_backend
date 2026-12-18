const mongoose = require('mongoose');

const ticketItemSchema = new mongoose.Schema({
  menuItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'Menu', required: true },
  name: { type: String, required: true, trim: true },
  quantity: { type: Number, required: true, min: 1 },
  note: { type: String, default: '', trim: true, maxlength: 500 },
  status: { type: String, enum: ['Pending', 'Preparing', 'Ready', 'Picked Up', 'Served', 'Cancelled'], default: 'Pending', index: true },
});

const ticketHistorySchema = new mongoose.Schema({
  from: { type: String, default: null },
  to: { type: String, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  note: { type: String, default: '', maxlength: 500 },
  at: { type: Date, default: Date.now },
});

const reissueHistorySchema = new mongoose.Schema({
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reason: { type: String, default: '', maxlength: 500 },
  at: { type: Date, default: Date.now },
});

const kitchenTicketSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  orderNumber: { type: String, required: true },
  ticketNumber: { type: String, required: true },
  revision: { type: Number, required: true, min: 1, default: 1 },
  status: {
    type: String,
    enum: ['Pending', 'Preparing', 'Ready', 'Picked Up', 'Served', 'Cancelled'],
    default: 'Pending',
    index: true,
  },
  items: { type: [ticketItemSchema], required: true, validate: [(items) => items.length > 0, 'KOT must contain at least one item'] },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  statusHistory: { type: [ticketHistorySchema], default: [] },
  reissueCount: { type: Number, default: 0, min: 0 },
  reissueHistory: { type: [reissueHistorySchema], default: [] },
}, { timestamps: true });

kitchenTicketSchema.index({ restaurantId: 1, ticketNumber: 1 }, { unique: true });
kitchenTicketSchema.index({ restaurantId: 1, orderId: 1, revision: 1 }, { unique: true });
kitchenTicketSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('KitchenTicket', kitchenTicketSchema);
