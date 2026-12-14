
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

    if (
      !restaurantName ||
      !ownerName ||
      !phone ||
      !email ||
      !city
    ) {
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

    const restaurant = await Restaurant.create({
      restaurantName,
      ownerName,
      phone,
      email,
      city,
      gst: gst || "",
      plan: plan || "Basic",
      paymentReceived: paymentReceived === true,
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

module.exports = {
  addRestaurant,
  getRestaurants,
};
