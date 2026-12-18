const express = require('express');
const router = express.Router();

const authorizeRoles = require('../middleware/authorizeRoles');
const { authenticateRestaurantUser, protectUser } = require('../middleware/userAuth');
const tableController = require('../controllers/tableController');

const hasTablePermission = (req) => req.accountType === 'staff'
  && Array.isArray(req.user.modulePermissions)
  && req.user.modulePermissions.includes('tables');

const tableReaders = (req, res, next) => {
  if (['owner', 'waiter', 'cashier'].includes(req.user.role)) return next();
  if (req.user.role === 'manager' && hasTablePermission(req)) return next();
  return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'Table access is not enabled for this account.' });
};

const tableStatusEditors = (req, res, next) => {
  if (['owner', 'waiter'].includes(req.user.role)) return next();
  if (req.user.role === 'manager' && hasTablePermission(req)) return next();
  return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'You cannot change table status.' });
};

const ownerOnly = [authorizeRoles('owner'), protectUser];
router.use(authenticateRestaurantUser);
router.get('/', tableReaders, tableController.getTables);
router.get('/:id', ...ownerOnly, tableController.getTableById);
router.patch('/:id/status', tableStatusEditors, tableController.updateTableStatus);
router.post('/', ...ownerOnly, tableController.addTable);
router.put('/:id', ...ownerOnly, tableController.updateTable);
router.delete('/:id', ...ownerOnly, tableController.deleteTable);

module.exports = router;
