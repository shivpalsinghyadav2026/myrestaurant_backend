const router = require('express').Router();
const auth = require('../controllers/authController');
const loginRateLimit = require('../middleware/loginRateLimit');
const { authenticateRestaurantUser } = require('../middleware/userAuth');

router.post('/login', loginRateLimit, auth.login);
router.get('/profile', authenticateRestaurantUser, auth.profile);
router.post('/change-password', authenticateRestaurantUser, auth.changePassword);

module.exports = router;
