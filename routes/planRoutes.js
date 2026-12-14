const router = require("express").Router();

const {
  getPlans,
  getPlanById,
  addPlan,
  updatePlan,
  deletePlan,
} = require("../controllers/planController");

const auth = require("../middleware/auth");

// All routes require Super Admin authentication
router.use(auth);
router.use(auth.requireRole("superadmin"));

// GET ALL
router.get("/", getPlans);

// GET SINGLE
router.get("/:id", getPlanById);

// ADD
router.post("/", addPlan);

// UPDATE
router.put("/:id", updatePlan);

// DELETE
router.delete("/:id", deletePlan);

module.exports = router;