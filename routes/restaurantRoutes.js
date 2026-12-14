
const router = require("express").Router();

const {
  addRestaurant,
  getRestaurants,
  getRestaurantById,
  updateRestaurant,
  updateRestaurantStatus,
  deleteRestaurant,
} = require("../controllers/restaurantController");

const { protectSuperAdmin } = require("../middleware/superAdminAuth");

router.use(protectSuperAdmin);

router.post("/", addRestaurant);
router.get("/", getRestaurants);
router.get("/:id", getRestaurantById);
router.put("/:id", updateRestaurant);
router.patch("/:id/status", updateRestaurantStatus);
router.delete("/:id", deleteRestaurant);

module.exports = router;
