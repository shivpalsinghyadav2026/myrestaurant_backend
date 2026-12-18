const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  staffId: { type: mongoose.Schema.Types.ObjectId, ref: 'Staff', required: true, index: true },
  dateKey: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  status: { type: String, required: true, enum: ['Present', 'Absent', 'On leave'] },
  markedBy: { type: mongoose.Schema.Types.ObjectId, required: true },
}, { timestamps: true });

schema.index({ restaurantId: 1, staffId: 1, dateKey: 1 }, { unique: true });

module.exports = mongoose.model('StaffAttendance', schema);
