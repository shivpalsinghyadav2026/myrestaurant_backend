const router = require("express").Router();

const { protectSuperAdmin } = require("../middleware/superAdminAuth");

const {
  getPlans,
  getPlanById,
  addPlan,
  updatePlan,
  deletePlan,
} = require("../controllers/planController");

// All routes require Super Admin login
router.use(protectSuperAdmin);

// GET ALL PLANS
router.get("/", getPlans);

// GET SINGLE PLAN
router.get("/:id", getPlanById);

// ADD PLAN
router.post("/", addPlan);

// UPDATE PLAN
router.put("/:id", updatePlan);

// DELETE PLAN
router.delete("/:id", deletePlan);

module.exports = router;