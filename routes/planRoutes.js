const router = require("express").Router();

const { protectSuperAdmin } = require("../middleware/superAdminAuth");

const {
  list,
  getById,
  create,
  update,
  remove,
} = require("../controllers/planController");

// All routes require Super Admin login
router.use(protectSuperAdmin);

// GET ALL PLANS
router.get("/", list);

// GET SINGLE PLAN
router.get("/:id", getById);

// ADD PLAN
router.post("/", create);

// UPDATE PLAN
router.put("/:id", update);

// DELETE PLAN
router.delete("/:id", remove);

module.exports = router;