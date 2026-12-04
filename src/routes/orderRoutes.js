const express = require("express");
const router = express.Router();
const requireAuthenticatedRole = require("../middleware/requireAuthenticatedRole");

const {
  createOrder,
  getOrders,
  getOrderById,
  getOrderItems,
  updateOrder,
  deleteOrder,
  trackOrder
} = require("../controllers/orderController");

router.post(
  "/",
  requireAuthenticatedRole(["CUSTOMER", "USER"], "user_id", true),
  createOrder
);

router.get("/", getOrders);

router.get(
  "/:id/track",
  requireAuthenticatedRole(["CUSTOMER", "USER"], "user_id", false),
  trackOrder
);

router.get("/:id", getOrderById);

router.get("/:id/items", getOrderItems);

router.put(
  "/:id",
  requireAuthenticatedRole(["VENDOR"], "user_id", false),
  updateOrder
);

router.delete("/:id", deleteOrder);



module.exports = router;
