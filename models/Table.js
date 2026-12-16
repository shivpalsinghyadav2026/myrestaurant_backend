
const mongoose = require('mongoose');

const tableSchema = new mongoose.Schema(
  {
    tableNumber: {
      type: String,
      required: [true, 'Table number is required'],
      trim: true,
      uppercase: true
    },

    tableName: {
      type: String,
      default: '',
      trim: true
    },

    capacity: {
      type: Number,
      required: [true, 'Seating capacity is required'],
      min: [1, 'Capacity must be at least 1']
    },

    location: {
      type: String,
      enum: ['indoor', 'outdoor', 'terrace', 'patio', ''],
      default: ''
    },

    type: {
      type: String,
      enum: ['regular', 'vip', 'family', 'couple', 'bar'],
      default: 'regular'
    },

    status: {
      type: String,
      enum: ['available', 'occupied', 'reserved', 'cleaning'],
      default: 'available'
    },

    restaurantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Restaurant',
      required: true,
      index: true
    }
  },
  { timestamps: true }
);

// Same restaurant cannot have duplicate table numbers
tableSchema.index(
  { restaurantId: 1, tableNumber: 1 },
  { unique: true }
);

module.exports = mongoose.model('Table', tableSchema);
