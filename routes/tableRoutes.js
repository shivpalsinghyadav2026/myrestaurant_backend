
const express = require('express');
const router = express.Router();

const { protectUser } = require('../middleware/userAuth');
const tableController = require('../controllers/tableController');

// All routes require owner authentication
router.use(protectUser);

// Add table
router.post('/', tableController.addTable);

// Get all tables
router.get('/', tableController.getTables);

// Get single table
router.get('/:id', tableController.getTableById);

// Update table
router.put('/:id', tableController.updateTable);

// Update only table status
router.patch('/:id/status', tableController.updateTableStatus);

// Delete table
router.delete('/:id', tableController.deleteTable);

module.exports = router;
