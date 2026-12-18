const mongoose = require('mongoose');
const Table = require('../models/Table');
const Order = require('../models/Order');
const { publishRestaurantEvent } = require('../utils/realtime');

// ADD TABLE
exports.addTable = async (req, res) => {
  try {
    const {
      tableNumber,
      tableName,
      capacity,
      location,
      type,
      status
    } = req.body;

    if (!tableNumber || !String(tableNumber).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Table number is required'
      });
    }

    if (
      capacity === undefined ||
      capacity === '' ||
      !Number.isInteger(Number(capacity)) ||
      Number(capacity) < 1
    ) {
      return res.status(400).json({
        success: false,
        message: 'Valid seating capacity is required'
      });
    }

    const table = await Table.create({
      tableNumber,
      tableName: tableName || '',
      capacity: Number(capacity),
      location: location || '',
      type: type || 'regular',
      status: status || 'available',
      restaurantId: req.user.restaurant
    });

    return res.status(201).json({
      success: true,
      message: 'Table added successfully',
      table
    });

  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'This table number already exists in your restaurant'
      });
    }

    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// GET ALL TABLES
exports.getTables = async (req, res) => {
  try {
    const { search, status, location, type } = req.query;

    const filter = {
      restaurantId: req.user.restaurant
    };

    if (status) filter.status = status;
    if (location) filter.location = location;
    if (type) filter.type = type;

    if (search) {
      filter.$or = [
        { tableNumber: { $regex: search, $options: 'i' } },
        { tableName: { $regex: search, $options: 'i' } }
      ];
    }

    const tables = await Table.find(filter).sort({
      createdAt: -1
    });

    return res.status(200).json({
      success: true,
      total: tables.length,
      tables
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// GET SINGLE TABLE
exports.getTableById = async (req, res) => {
  try {
    const table = await Table.findOne({
      _id: req.params.id,
      restaurantId: req.user.restaurant
    });

    if (!table) {
      return res.status(404).json({
        success: false,
        message: 'Table not found'
      });
    }

    return res.status(200).json({
      success: true,
      table
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// UPDATE TABLE
exports.updateTable = async (req, res) => {
  try {
    const allowedFields = [
      'tableNumber',
      'tableName',
      'capacity',
      'location',
      'type',
      'status'
    ];

    const updateData = {};

    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        updateData[field] = req.body[field];
      }
    });

    if (
      updateData.tableNumber !== undefined &&
      !String(updateData.tableNumber).trim()
    ) {
      return res.status(400).json({
        success: false,
        message: 'Table number cannot be empty'
      });
    }

    if (
      updateData.capacity !== undefined &&
      (
        updateData.capacity === '' ||
        !Number.isInteger(Number(updateData.capacity)) ||
        Number(updateData.capacity) < 1
      )
    ) {
      return res.status(400).json({
        success: false,
        message: 'Valid seating capacity is required'
      });
    }

    if (updateData.capacity !== undefined) {
      updateData.capacity = Number(updateData.capacity);
    }

    const table = await Table.findOneAndUpdate(
      {
        _id: req.params.id,
        restaurantId: req.user.restaurant
      },
      updateData,
      {
        new: true,
        runValidators: true
      }
    );

    if (!table) {
      return res.status(404).json({
        success: false,
        message: 'Table not found'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Table updated successfully',
      table
    });

  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'This table number already exists in your restaurant'
      });
    }

    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// UPDATE TABLE STATUS
exports.updateTableStatus = async (req, res) => {
  try {
    const allowedStatuses = ['available', 'reserved', 'cleaning'];

    const { status } = req.body;

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid table status. Busy tables are controlled by active orders.'
      });
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid table ID' });
    }

    const tableFilter = { _id: req.params.id, restaurantId: req.user.restaurant };
    const existingTable = await Table.findOne(tableFilter);
    if (!existingTable) {
      return res.status(404).json({ success: false, message: 'Table not found' });
    }

    const activeOrder = await Order.exists({
      restaurantId: req.user.restaurant,
      tableId: existingTable._id,
      status: { $nin: ['Completed', 'Cancelled'] }
    });
    if (activeOrder) {
      return res.status(409).json({
        success: false,
        code: 'TABLE_HAS_ACTIVE_ORDER',
        message: 'This table has an active order. Complete or cancel it before changing the table status.'
      });
    }

    const table = await Table.findOneAndUpdate(tableFilter, { status }, { new: true, runValidators: true });

    publishRestaurantEvent(req.user.restaurant, 'table:changed', { tableId: String(table._id), status: table.status });

    return res.status(200).json({
      success: true,
      message: 'Table status updated successfully',
      table
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// DELETE TABLE
exports.deleteTable = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid table ID'
      });
    }

    const activeOrder = await Order.exists({
      restaurantId: req.user.restaurant,
      tableId: req.params.id,
      status: { $nin: ['Completed', 'Cancelled'] }
    });
    if (activeOrder) {
      return res.status(409).json({
        success: false,
        message: 'Table cannot be deleted while it has active orders'
      });
    }

    const table = await Table.findOneAndDelete({
      _id: req.params.id,
      restaurantId: req.user.restaurant
    });

    if (!table) {
      return res.status(404).json({
        success: false,
        message: 'Table not found'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Table deleted successfully'
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};
