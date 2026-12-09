
const express = require("express");
const router = express.Router();

const requireAuthenticatedRole = require(
  "../middleware/requireAuthenticatedRole",
);

const controller = require(
  "../controllers/notificationCampaignController",
);

const adminAuth = requireAuthenticatedRole(
  ["ADMIN", "SUPER_ADMIN"],
  "user_id",
  false,
);

router.post("/", adminAuth, controller.createCampaign);
router.get("/", adminAuth, controller.getCampaigns);
router.get("/:id", adminAuth, controller.getCampaignById);

router.post("/:id/send", adminAuth, controller.sendCampaignNow);

router.patch("/:id/pause", adminAuth, controller.pauseCampaign);
router.patch("/:id/resume", adminAuth, controller.resumeCampaign);
router.patch("/:id/cancel", adminAuth, controller.cancelCampaign);

module.exports = router;
