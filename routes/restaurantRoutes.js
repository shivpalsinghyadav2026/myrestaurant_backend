const router = require('express').Router();
const { protectSuperAdmin } = require('../middleware/superAdminAuth');
const c = require('../controllers/restaurantController');

const renewalRequests = require('../controllers/renewalRequestController');
const { authenticateRestaurantUser } = require('../middleware/userAuth');

// The signed-in Owner can request renewal for their own restaurant.
router.post('/renewal-request', authenticateRestaurantUser, renewalRequests.create);

// Remaining restaurant management routes are Super Admin only.
router.use(protectSuperAdmin);
router.get('/renewal-requests', renewalRequests.list);
router.patch('/:id/renewal-request/review', renewalRequests.dismiss);

router.post('/', c.addRestaurant);
router.get('/', c.getRestaurants);
router.get('/:id', c.getRestaurantById);
router.put('/:id', c.updateRestaurant);
router.patch('/:id/status', c.updateRestaurantStatus);
router.post('/:id/renew', c.renewRestaurant);
router.post('/:id/reset-password', c.resetRestaurantPassword);
router.delete('/:id', c.deleteRestaurant);

module.exports = router;


