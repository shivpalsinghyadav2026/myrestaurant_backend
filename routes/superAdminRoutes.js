const router = require('express').Router();
const { protectSuperAdmin } = require('../middleware/superAdminAuth');
const superAdmin = require('../controllers/superAdminController');

router.post('/login', superAdmin.login);
router.get('/me', protectSuperAdmin, superAdmin.me);
router.post('/change-password', protectSuperAdmin, superAdmin.changePassword);

module.exports = router;