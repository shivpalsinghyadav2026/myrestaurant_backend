const mongoose = require('mongoose');

module.exports = mongoose.model('SuperAdmin', new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true },
  active: { type: Boolean, default: true },
  lastLoginAt: Date,
}, { timestamps: true }));