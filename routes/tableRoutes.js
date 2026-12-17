
const express = require('express');
const router = express.Router();

const authorizeRoles = require('../middleware/authorizeRoles');
const { authenticateRestaurantUser, protectUser } = require('../middleware/userAuth');
const tableController = require('../controllers/tableController');

const tableReaders = authorizeRoles('owner', 'manager', 'waiter', 'cashier');
router.get('/', authenticateRestaurantUser, tableReaders, tableController.getTables);
router.get('/:id', authenticateRestaurantUser, authorizeRoles('owner'), tableController.getTableById);

// Table writes remain owner-only.
router.use(protectUser);

// Add table
router.post('/', tableController.addTable);

// Update table
router.put('/:id', tableController.updateTable);

// Update only table status
router.patch('/:id/status', tableController.updateTableStatus);

// Delete table
router.delete('/:id', tableController.deleteTable);

module.exports = router;
