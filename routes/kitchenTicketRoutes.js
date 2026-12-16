const router = require('express').Router();
const authorizeRoles = require('../middleware/authorizeRoles');
const { authenticateRestaurantUser } = require('../middleware/userAuth');
const tickets = require('../controllers/kitchenTicketController');

router.use(authenticateRestaurantUser);

router.get('/', authorizeRoles('owner', 'manager', 'waiter', 'kitchen'), tickets.listTickets);
router.get('/:id', authorizeRoles('owner', 'manager', 'waiter', 'kitchen'), tickets.getTicketById);
router.patch('/:id/status', authorizeRoles('owner', 'manager', 'kitchen'), tickets.updateTicketStatus);
router.post('/:id/reissue', authorizeRoles('owner', 'manager', 'waiter', 'kitchen'), tickets.reissueTicket);

module.exports = router;
