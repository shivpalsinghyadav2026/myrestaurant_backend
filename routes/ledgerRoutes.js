const router = require('express').Router();
const { authenticateRestaurantUser } = require('../middleware/userAuth');
const ledger = require('../controllers/ledgerController');

const access = (req, res, next) => {
  const role = req.user.role;
  if (role === 'owner') return next();
  if (role === 'manager' && (req.accountType === 'staff' ? (req.user.modulePermissions || []).includes('ledger') : true)) return next();
  if (role === 'cashier') return next();
  return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'You do not have ledger access.' });
};
router.use(authenticateRestaurantUser, access);
router.get('/summary', ledger.summary);
router.get('/customers', ledger.customers);
router.post('/customers', ledger.createCustomer);
router.get('/customers/:id', ledger.customer);
router.put('/customers/:id', ledger.updateCustomer);
router.post('/customers/:id/payment', ledger.payment);
router.post('/customers/:id/adjust', ledger.adjust);
router.post('/settle-order', ledger.settleOrder);
router.post('/credit-sale', ledger.creditSale);
router.post('/credit-refund', ledger.creditRefund);
module.exports = router;
