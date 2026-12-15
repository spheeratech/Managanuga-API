
const express = require("express");
const requireAuthenticatedRole = require("../middleware/requireAuthenticatedRole");
const router = express.Router();

const {
  createAdminOrder,
  getAdminOrders,
  getAdminOrderStatistics,
  getAdminOrderById,
  getShiprocketTracking,
  updateAdminOrder,
  deleteAdminOrder,
  deleteAllAdminOrders,
  verifyAdminOrder,
  saveOrderPackages,
} = require("../controllers/adminOrderController");

// router.post("/", createAdminOrder);

// Get all admin orders
router.get(
  "/",
  requireAuthenticatedRole(["SUPER_ADMIN", "ADMIN"], "userId"),
  getAdminOrders,
);

// Get admin order statistics
// IMPORTANT: Keep this BEFORE /:id
router.get(
  "/statistics",
  requireAuthenticatedRole(["SUPER_ADMIN", "ADMIN"], "userId"),
  getAdminOrderStatistics,
);

// Get live Shiprocket tracking
router.get(
  "/:id/tracking",
  requireAuthenticatedRole(["SUPER_ADMIN", "ADMIN"]),
  getShiprocketTracking,
);

// Get order details
router.get(
  "/:id",
  requireAuthenticatedRole(["SUPER_ADMIN", "ADMIN", "VENDOR"]),
  getAdminOrderById,
);

// Verify and accept order
router.put(
  "/:id/verify",
  requireAuthenticatedRole(
    ["SUPER_ADMIN", "ADMIN", "VENDOR"],
    "acceptedByUserId",
  ),
  verifyAdminOrder,
);

// Save packaging - platform accounts only
router.post(
  "/:id/packages",
  requireAuthenticatedRole(["SUPER_ADMIN", "ADMIN"]),
  saveOrderPackages,
);

// Update order
router.put(
  "/:id",
  requireAuthenticatedRole(["SUPER_ADMIN", "ADMIN", "VENDOR"]),
  updateAdminOrder,
);

// router.delete("/delete-all", deleteAllAdminOrders);
// router.delete("/:id", deleteAdminOrder);

module.exports = router;
