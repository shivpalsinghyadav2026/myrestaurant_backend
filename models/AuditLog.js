const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, required: true },
  actorName: { type: String, default: '' },
  actorRole: { type: String, required: true },
  method: { type: String, required: true },
  resource: { type: String, required: true },
  statusCode: { type: Number, required: true },
}, { timestamps: true });

auditLogSchema.index({ restaurantId:  1, createdAt: -1 });
auditLogSchema.index({ restaurantId: 1, actorId: 1, createdAt: -1 });
auditLogSchema.index({ restaurantId: 1, actorRole: 1, createdAt: -1 });

module.exports = mongoose.model('AuditLog', auditLogSchema);
