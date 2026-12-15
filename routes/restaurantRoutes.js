const router = require('express').Router();
const { protectSuperAdmin } = require('../middleware/superAdminAuth');
const c = require('../controllers/restaurantController');

// every restaurant route is for the superadmin only
router.use(protectSuperAdmin);

router.post('/', c.addRestaurant);
router.get('/', c.getRestaurants);
router.get('/:id', c.getRestaurantById);
router.put('/:id', c.updateRestaurant);
router.patch('/:id/status', c.updateRestaurantStatus);
router.post('/:id/renew', c.renewRestaurant);
router.post('/:id/reset-password', c.resetRestaurantPassword);
router.delete('/:id', c.deleteRestaurant);

module.exports = router;