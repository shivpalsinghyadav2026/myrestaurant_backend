const router = require('express').Router();
const auth = require('../controllers/authController');
const { protectUser } = require('../middleware/userAuth');

router.post('/login', auth.login);
router.get('/profile', protectUser, auth.profile);
router.post('/change-password', protectUser, auth.changePassword);

module.exports = router;
