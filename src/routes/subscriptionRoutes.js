const express = require("express");
const requireAuthenticatedRole = require("../middleware/requireAuthenticatedRole");

const router = express.Router();

const {
  getSubscriptionPlans,
  getMyMembership,
  getMembershipWallet,
  acceptSubscriptionTerms,
  createSubscriptionOrder,
  verifySubscriptionPayment,
  validateReferralCode,
  createSubscriptionPlan,
  toggleSubscriptionPlanStatus,
  deleteSubscriptionPlan,
  assignSubscriptionToCustomer,
  getAdminSubscriptionPlans,
  updateSubscriptionPlan,
} = require("../controllers/subscriptionController");

router.get("/plans", getSubscriptionPlans);
router.get("/my-membership", getMyMembership);
router.get(
  "/my-membership-wallet",
  requireAuthenticatedRole(["CUSTOMER", "USER"], "userId", true),
  getMembershipWallet,
);
router.put("/accept-terms", acceptSubscriptionTerms);
router.post("/create-order", createSubscriptionOrder);
router.post("/validate-referral", validateReferralCode);
router.post("/verify-payment", verifySubscriptionPayment);
router.get("/admin/plans", getAdminSubscriptionPlans);
router.post("/admin/plans", createSubscriptionPlan);
router.patch("/admin/plans/:planId/status", toggleSubscriptionPlanStatus);
router.delete("/admin/plans/:planId", deleteSubscriptionPlan);
router.put(
  "/admin/customer/:userId/subscription",
  assignSubscriptionToCustomer,
);
router.put("/admin/plans/:planId", updateSubscriptionPlan);
module.exports = router;
