const router = require('express').Router();
const { authenticateRestaurantUser } = require('../middleware/userAuth');
const reports = require('../controllers/reportsController');

const access = (req, res, next) => {
  if (req.user.role === 'owner') return next();
  if (req.user.role === 'manager' && (req.accountType === 'staff' ? (req.user.modulePermissions || []).includes('reports') : true)) return next();
  if (req.user.role === 'cashier') return next();
  return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'You do not have report access.' });
};
router.use(authenticateRestaurantUser, access);
router.get('/sales', reports.sales);
router.get('/payment-modes', reports.paymentModes);
router.get('/top-items', reports.topItems);
router.get('/tax', reports.tax);
router.get('/refunds', reports.refunds);
router.get('/expenses', reports.expenses);
router.get('/profit', reports.profit);
router.get('/staff', reports.staff);
router.get('/credit', reports.credit);
router.get('/inventory', reports.inventory);
router.get('/audit-logs', reports.auditLogs);
module.exports = router;
