
const router = require('express').Router();

const { protectUser } = require('../middleware/userAuth');
const menuController = require('../controllers/menuController');

// All menu APIs require restaurant owner authentication
router.use(protectUser);

router.post('/', menuController.addMenu);
router.get('/', menuController.getMenus);
router.get('/:id', menuController.getMenuById);
router.put('/:id', menuController.updateMenu);
router.delete('/:id', menuController.deleteMenu);
router.patch('/:id/status', menuController.updateMenuStatus);

module.exports = router;
