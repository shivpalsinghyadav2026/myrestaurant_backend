const Plan = require("../models/Plan");

// GET ALL PLANS
const getPlans = async (req, res) => {
  try {
    const plans = await Plan.find().sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      total: plans.length,
      plans,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// GET SINGLE PLAN
const getPlanById = async (req, res) => {
  try {
    const plan = await Plan.findById(req.params.id);

    if (!plan) {
      return res.status(404).json({
        success: false,
        message: "Plan not found",
      });
    }

    return res.status(200).json({
      success: true,
      plan,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ADD PLAN
const addPlan = async (req, res) => {
  try {
    const {
      name,
      price,
      validity,
      devices,
      maxStaff,
      maxOrders,
      features,
      status,
    } = req.body;

    if (!name || price === undefined || !validity || !devices) {
      return res.status(400).json({
        success: false,
        message: "Name, price, validity and devices are required",
      });
    }

    if (
      !Number.isFinite(Number(price)) ||
      Number(price) < 0 ||
      !Number.isInteger(Number(validity)) ||
      Number(validity) <= 0 ||
      !Number.isInteger(Number(devices)) ||
      Number(devices) <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Please enter valid plan values",
      });
    }

    if (maxStaff !== undefined &&
        (!Number.isInteger(Number(maxStaff)) || Number(maxStaff) < 0)) {
      return res.status(400).json({
        success: false,
        message: "Invalid maximum staff value",
      });
    }

    if (maxOrders !== undefined &&
        (!Number.isInteger(Number(maxOrders)) || Number(maxOrders) < 0)) {
      return res.status(400).json({
        success: false,
        message: "Invalid maximum orders value",
      });
    }

    if (status && !["active", "inactive"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid plan status",
      });
    }

    const existingPlan = await Plan.findOne({
      name: name.trim(),
    });

    if (existingPlan) {
      return res.status(409).json({
        success: false,
        message: "Plan name already exists",
      });
    }

    const plan = await Plan.create({
      name: name.trim(),
      price: Number(price),
      validity: Number(validity),
      devices: Number(devices),
      maxStaff: maxStaff === undefined ? 5 : Number(maxStaff),
      maxOrders: maxOrders === undefined ? 1000 : Number(maxOrders),
      features: Array.isArray(features) ? features : [],
      status: status || "active",
    });

    return res.status(201).json({
      success: true,
      message: "Plan created successfully",
      plan,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// UPDATE PLAN
const updatePlan = async (req, res) => {
  try {
    const {
      name,
      price,
      validity,
      devices,
      maxStaff,
      maxOrders,
      features,
      status,
    } = req.body;

    const plan = await Plan.findById(req.params.id);

    if (!plan) {
      return res.status(404).json({
        success: false,
        message: "Plan not found",
      });
    }

    if (name !== undefined) {
      if (!name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Plan name cannot be empty",
        });
      }

      const duplicate = await Plan.findOne({
        name: name.trim(),
        _id: { $ne: plan._id },
      });

      if (duplicate) {
        return res.status(409).json({
          success: false,
          message: "Another plan already uses this name",
        });
      }

      plan.name = name.trim();
    }

    if (price !== undefined) {
      if (!Number.isFinite(Number(price)) || Number(price) < 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid price",
        });
      }
      plan.price = Number(price);
    }

    if (validity !== undefined) {
      if (!Number.isInteger(Number(validity)) || Number(validity) <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid validity",
        });
      }
      plan.validity = Number(validity);
    }

    if (devices !== undefined) {
      if (!Number.isInteger(Number(devices)) || Number(devices) <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid device limit",
        });
      }
      plan.devices = Number(devices);
    }

    if (maxStaff !== undefined) {
      if (!Number.isInteger(Number(maxStaff)) || Number(maxStaff) < 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid maximum staff value",
        });
      }
      plan.maxStaff = Number(maxStaff);
    }

    if (maxOrders !== undefined) {
      if (!Number.isInteger(Number(maxOrders)) || Number(maxOrders) < 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid maximum orders value",
        });
      }
      plan.maxOrders = Number(maxOrders);
    }

    if (features !== undefined) {
      if (!Array.isArray(features) ||
          !features.every((item) => typeof item === "string")) {
        return res.status(400).json({
          success: false,
          message: "Features must be an array of strings",
        });
      }
      plan.features = features;
    }

    if (status !== undefined) {
      if (!["active", "inactive"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid plan status",
        });
      }
      plan.status = status;
    }

    await plan.save();

    return res.status(200).json({
      success: true,
      message: "Plan updated successfully",
      plan,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// DELETE PLAN
const deletePlan = async (req, res) => {
  try {
    const plan = await Plan.findById(req.params.id);

    if (!plan) {
      return res.status(404).json({
        success: false,
        message: "Plan not found",
      });
    }

    await plan.deleteOne();

    return res.status(200).json({
      success: true,
      message: "Plan deleted successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// EXPORT
module.exports = {
  getPlans,
  getPlanById,
  addPlan,
  updatePlan,
  deletePlan,
};