const router = require('express').Router();
const { authenticateRestaurantUser } = require('../middleware/userAuth');
const reports = require('../controllers/reportsController');
router.use(authenticateRestaurantUser);
router.get('/summary', reports.dashboard);
module.exports = router;
