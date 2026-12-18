const router = require('express').Router();
const staff = require('../controllers/staffController');
const { authenticateRestaurantUser, protectOwner } = require('../middleware/userAuth');

router.use(authenticateRestaurantUser);
router.get('/directory', staff.directory);
router.get('/attendance', protectOwner, staff.attendance);
router.put('/attendance', protectOwner, staff.markAttendance);
router.use(protectOwner);
router.post('/', staff.create);
router.get('/', staff.list);
router.get('/:id', staff.one);
router.put('/:id', staff.update);
router.patch('/:id/status', staff.status);
router.patch('/:id/module-permissions', staff.modulePermissions);
router.post('/:id/reset-password', staff.resetPassword);
router.delete('/:id', staff.remove);

module.exports = router;
