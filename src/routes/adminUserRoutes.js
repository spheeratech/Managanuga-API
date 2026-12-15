const express = require("express");
const requireAuthenticatedRole = require("../middleware/requireAuthenticatedRole");

const router = express.Router();

const {
  createUser,
  getUsersByUserId,
  getAdminCustomers,
  getAdminUserStatistics,
  updateUserStatus,
  loginUser,
  updateUser,
  deleteUser,
} = require("../controllers/adminUserController");

router.post("/", createUser);
router.post("/login", loginUser);

// Admin dashboard - customers
router.get(
  "/customers",
  requireAuthenticatedRole(["SUPER_ADMIN", "ADMIN"], "userId"),
  getAdminCustomers,
);

// Admin dashboard - statistics
router.get(
  "/statistics",
  requireAuthenticatedRole(["SUPER_ADMIN", "ADMIN"], "userId"),
  getAdminUserStatistics,
);

// Existing user-management routes
router.get("/", getUsersByUserId);

router.put("/:userId", updateUser);
router.delete("/:userId", deleteUser);
router.patch("/:userId/status", updateUserStatus);

module.exports = router;