const router = require('express').Router();
const authorizeRoles = require('../middleware/authorizeRoles');
const { authenticateRestaurantUser } = require('../middleware/userAuth');
const orders = require('../controllers/orderController');

const orderReaders = authorizeRoles('owner', 'manager', 'waiter', 'cashier');
const orderCreators = authorizeRoles('owner', 'manager', 'waiter', 'cashier');

router.use(authenticateRestaurantUser);

router.get('/settings/tax', authorizeRoles('owner'), orders.getTaxSettings);
router.patch('/settings/tax', authorizeRoles('owner'), orders.updateTaxSettings);
router.get('/discount-permissions', authorizeRoles('owner'), orders.getDiscountManagers);
router.patch('/discount-permissions/:managerId', authorizeRoles('owner'), orders.setManagerDiscountPermission);

router.post('/', orderCreators, orders.createOrder);
router.get('/', orderReaders, orders.listOrders);
router.get('/transactions', authorizeRoles('owner', 'manager', 'cashier'), orders.listTransactions);
router.get('/:id/history', orderReaders, orders.getOrderHistory);
router.post('/:id/confirm', orderCreators, orders.confirmOrder);
router.post('/:id/bill-request', authorizeRoles('owner', 'manager', 'waiter'), orders.requestBill);
router.patch('/:id/status', orderReaders, orders.updateOrderStatus);
router.patch('/:id/items/:itemId/status', authorizeRoles('owner', 'manager', 'waiter', 'kitchen'), orders.updateOrderItemStatus);
router.post('/:id/payments', authorizeRoles('owner', 'manager', 'cashier'), orders.recordPayment);
router.post('/:id/refunds', authorizeRoles('owner'), orders.recordRefund);
router.patch('/:id', orderCreators, orders.updateOrder);
router.get('/:id', orderReaders, orders.getOrderById);

module.exports = router;
