const router = require('express').Router();
const { authenticateRestaurantUser } = require('../middleware/userAuth');
const expenses = require('../controllers/expensesController');

const access = (req, res, next) => {
  const role = req.user.role;
  if (role === 'owner') return next();
  if (role === 'manager' && (req.accountType === 'staff' ? (req.user.modulePermissions || []).includes('expenses') : true)) return next();
  if (role === 'cashier') return next();
  return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'You do not have expense access.' });
};
router.use(authenticateRestaurantUser, access);
router.get('/summary', expenses.summary);
router.get('/', expenses.list);
router.post('/', expenses.create);
router.get('/:id', expenses.one);
router.put('/:id', expenses.update);
router.delete('/:id', expenses.remove);
module.exports = router;
