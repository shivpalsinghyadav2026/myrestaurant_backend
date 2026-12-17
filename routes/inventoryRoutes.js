const router = require('express').Router();
const { authenticateRestaurantUser } = require('../middleware/userAuth');
const inventory = require('../controllers/inventoryController');

const inventoryAccess = (req, res, next) => {
  if (req.user.role === 'owner') return next();
  if (req.user.role === 'manager' && (
    req.accountType === 'staff'
      ? (req.user.modulePermissions || []).includes('inventory')
      : req.user.inventoryPermission === true
  )) return next();
  if (req.user.role === 'kitchen') return next();
  return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'You do not have inventory access.' });
};

router.use(authenticateRestaurantUser, inventoryAccess);
router.use((req, res, next) => {
  if (req.user.role === 'kitchen' && req.method !== 'GET') {
    return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'Kitchen has read-only inventory access.' });
  }
  return next();
});
router.get('/summary', inventory.summary);
router.get('/low-stock', inventory.lowStock);
router.get('/history', inventory.history);
router.post('/stock-in', inventory.stockIn);
router.post('/stock-out', inventory.stockOut);
router.post('/adjust', inventory.adjust);
router.post('/wastage', inventory.wastage);
router.get('/materials', inventory.materials);
router.post('/materials', inventory.createMaterial);
router.get('/materials/:id', inventory.oneMaterial);
router.put('/materials/:id', inventory.updateMaterial);
router.patch('/materials/:id/status', inventory.updateStatus);
router.delete('/materials/:id', inventory.deleteMaterial);

module.exports = router;
