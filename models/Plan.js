const mongoose = require("mongoose");

const planSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      unique: true,
    },

    price: {
      type: Number,
      required: true,
      min: 0,
    },

    validity: {
      type: Number,
      required: true,
      default: 30,
    },

    devices: {
      type: Number,
      required: true,
      default: 5,
    },

    maxStaff: {
      type: Number,
      default: 5,
      min: 0,
    },

    maxOrders: {
      type: Number,
      default: 1000,
      min: 0,
    },

    features: {
      type: [String],
      default: [],
    },

    status: {
      type: String,
      enum: ["active", "inactive"],
      default: "active",
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Plan", planSchema);