
const router = require('express').Router();

const authorizeRoles = require('../middleware/authorizeRoles');
const { authenticateRestaurantUser, protectUser } = require('../middleware/userAuth');
const menuController = require('../controllers/menuController');

router.get(
  '/',
  authenticateRestaurantUser,
  authorizeRoles('owner', 'manager', 'waiter', 'cashier'),
  menuController.getMenus
);

// Menu writes and item details remain owner-only.
router.use(protectUser);

router.post('/', menuController.addMenu);
router.get('/:id', menuController.getMenuById);
router.put('/:id', menuController.updateMenu);
router.delete('/:id', menuController.deleteMenu);
router.patch('/:id/status', menuController.updateMenuStatus);

module.exports = router;
