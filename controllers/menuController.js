
const mongoose = require('mongoose');
const Menu = require('../models/Menu');

// ADD MENU ITEM
exports.addMenu = async (req, res) => {
  try {
    const { name, cat, price } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Item name is required',
      });
    }

    if (
      price === undefined ||
      price === null ||
      price === '' ||
      !Number.isFinite(Number(price)) ||
      Number(price) < 0
    ) {
      return res.status(400).json({
        success: false,
        message: 'Valid non-negative price is required',
      });
    }

    const menu = await Menu.create({
      name: name.trim(),
      cat: typeof cat === 'string' ? cat.trim() : '',
      price: Number(price),
      restaurantId: req.user.restaurant,
    });

    return res.status(201).json({
      success: true,
      message: 'Menu item added successfully',
      menu,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'This menu item already exists in your restaurant',
      });
    }

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};


// GET ALL MENU ITEMS
exports.getMenus = async (req, res) => {
  try {
    const { search, category, status } = req.query;

    const filter = {
      restaurantId: req.user.restaurant,
    };

    if (search && search.trim()) {
      filter.$or = [
        { name: { $regex: search.trim(), $options: 'i' } },
        { cat: { $regex: search.trim(), $options: 'i' } },
      ];
    }

    if (category && category.trim()) {
      filter.cat = category.trim();
    }

    if (status && ['active', 'inactive'].includes(status)) {
      filter.status = status;
    }

    const menus = await Menu.find(filter).sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      total: menus.length,
      menus,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};


// GET SINGLE MENU ITEM
exports.getMenuById = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid menu ID',
      });
    }

    const menu = await Menu.findOne({
      _id: req.params.id,
      restaurantId: req.user.restaurant,
    });

    if (!menu) {
      return res.status(404).json({
        success: false,
        message: 'Menu item not found',
      });
    }

    return res.status(200).json({
      success: true,
      menu,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};


// UPDATE MENU ITEM
exports.updateMenu = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid menu ID',
      });
    }

    const { name, cat, price, status } = req.body;

    const updateData = {};

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Valid item name is required',
        });
      }
      updateData.name = name.trim();
    }

    if (cat !== undefined) {
      if (typeof cat !== 'string') {
        return res.status(400).json({
          success: false,
          message: 'Category must be text',
        });
      }
      updateData.cat = cat.trim();
    }

    if (price !== undefined) {
      if (
        price === '' ||
        !Number.isFinite(Number(price)) ||
        Number(price) < 0
      ) {
        return res.status(400).json({
          success: false,
          message: 'Valid non-negative price is required',
        });
      }
      updateData.price = Number(price);
    }

    if (status !== undefined) {
      if (!['active', 'inactive'].includes(status)) {
        return res.status(400).json({
          success: false,
          message: 'Status must be active or inactive',
        });
      }
      updateData.status = status;
    }

    const menu = await Menu.findOneAndUpdate(
      {
        _id: req.params.id,
        restaurantId: req.user.restaurant,
      },
      { $set: updateData },
      { new: true, runValidators: true }
    );

    if (!menu) {
      return res.status(404).json({
        success: false,
        message: 'Menu item not found',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Menu item updated successfully',
      menu,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'This menu item already exists in your restaurant',
      });
    }

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};


// DELETE MENU ITEM
exports.deleteMenu = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid menu ID',
      });
    }

    const menu = await Menu.findOneAndDelete({
      _id: req.params.id,
      restaurantId: req.user.restaurant,
    });

    if (!menu) {
      return res.status(404).json({
        success: false,
        message: 'Menu item not found',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Menu item deleted successfully',
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};


// UPDATE MENU STATUS
exports.updateMenuStatus = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid menu ID',
      });
    }

    const { status } = req.body;

    if (!['active', 'inactive'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Status must be active or inactive',
      });
    }

    const menu = await Menu.findOneAndUpdate(
      {
        _id: req.params.id,
        restaurantId: req.user.restaurant,
      },
      { $set: { status } },
      { new: true, runValidators: true }
    );

    if (!menu) {
      return res.status(404).json({
        success: false,
        message: 'Menu item not found',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Menu status updated successfully',
      menu,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
