
const mongoose = require("mongoose");
const Restaurant = require("../models/Restaurant");

// ADD RESTAURANT
const addRestaurant = async (req, res) => {
  try {
    const {
      restaurantName,
      ownerName,
      phone,
      email,
      city,
      gst,
      plan,
      paymentReceived,
    } = req.body;

    if (!restaurantName || !ownerName || !phone || !email || !city) {
      return res.status(400).json({
        success: false,
        message: "Please fill all required fields",
      });
    }

    if (plan && !["Basic", "Pro"].includes(plan)) {
      return res.status(400).json({
        success: false,
        message: "Invalid plan selected",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedPhone = phone.trim();

    const existing = await Restaurant.findOne({
      $or: [
        { email: normalizedEmail },
        { phone: normalizedPhone },
      ],
    });

    if (existing) {
      return res.status(409).json({
        success: false,
        message: "Email or phone already registered",
      });
    }

    const restaurant = await Restaurant.create({
      restaurantName: restaurantName.trim(),
      ownerName: ownerName.trim(),
      phone: normalizedPhone,
      email: normalizedEmail,
      city: city.trim(),
      gst: gst || "",
      plan: plan || "Basic",
      paymentReceived: paymentReceived === true,
      isActive: true,
    });

    res.status(201).json({
      success: true,
      message: "Restaurant added successfully",
      restaurant,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// GET ALL RESTAURANTS
const getRestaurants = async (req, res) => {
  try {
    const restaurants = await Restaurant.find().sort({
      createdAt: -1,
    });

    res.status(200).json({
      success: true,
      total: restaurants.length,
      restaurants,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// GET SINGLE RESTAURANT
const getRestaurantById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid restaurant ID",
      });
    }

    const restaurant = await Restaurant.findById(id);

    if (!restaurant) {
      return res.status(404).json({
        success: false,
        message: "Restaurant not found",
      });
    }

    res.status(200).json({
      success: true,
      restaurant,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// UPDATE RESTAURANT
const updateRestaurant = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid restaurant ID",
      });
    }

    const allowedFields = [
      "restaurantName",
      "ownerName",
      "phone",
      "email",
      "city",
      "gst",
      "plan",
      "paymentReceived",
    ];

    const updateData = {};

    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        updateData[field] = req.body[field];
      }
    });

    if (
      updateData.restaurantName !== undefined &&
      !String(updateData.restaurantName).trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Restaurant name cannot be empty",
      });
    }

    if (
      updateData.plan &&
      !["Basic", "Pro"].includes(updateData.plan)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid plan selected",
      });
    }

    if (updateData.email !== undefined) {
      updateData.email = String(updateData.email).trim().toLowerCase();
    }

    if (updateData.phone !== undefined) {
      updateData.phone = String(updateData.phone).trim();
    }

    const duplicateConditions = [];

    if (updateData.email) {
      duplicateConditions.push({ email: updateData.email });
    }

    if (updateData.phone) {
      duplicateConditions.push({ phone: updateData.phone });
    }

    if (duplicateConditions.length > 0) {
      const duplicate = await Restaurant.findOne({
        _id: { $ne: id },
        $or: duplicateConditions,
      });

      if (duplicate) {
        return res.status(409).json({
          success: false,
          message: "Email or phone already used by another restaurant",
        });
      }
    }

    const restaurant = await Restaurant.findByIdAndUpdate(
      id,
      updateData,
      {
        new: true,
        runValidators: true,
      }
    );

    if (!restaurant) {
      return res.status(404).json({
        success: false,
        message: "Restaurant not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Restaurant updated successfully",
      restaurant,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ACTIVATE / SUSPEND RESTAURANT
const updateRestaurantStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { isActive } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid restaurant ID",
      });
    }

    if (typeof isActive !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "isActive must be true or false",
      });
    }

    const restaurant = await Restaurant.findByIdAndUpdate(
      id,
      { isActive },
      { new: true }
    );

    if (!restaurant) {
      return res.status(404).json({
        success: false,
        message: "Restaurant not found",
      });
    }

    res.status(200).json({
      success: true,
      message: isActive
        ? "Restaurant activated successfully"
        : "Restaurant suspended successfully",
      restaurant,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// DELETE RESTAURANT
const deleteRestaurant = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid restaurant ID",
      });
    }

    const restaurant = await Restaurant.findByIdAndDelete(id);

    if (!restaurant) {
      return res.status(404).json({
        success: false,
        message: "Restaurant not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Restaurant deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

module.exports = {
  addRestaurant,
  getRestaurants,
  getRestaurantById,
  updateRestaurant,
  updateRestaurantStatus,
  deleteRestaurant,
};
