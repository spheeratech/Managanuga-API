
const express = require("express");
const router = express.Router();

const requireAuthenticatedRole = require(
  "../middleware/requireAuthenticatedRole",
);

const installationController = require(
  "../controllers/installationController",
);

// All authenticated app account roles
const APP_ROLES = [
  "CUSTOMER",
  "USER",
  "VENDOR",
  "RESELLER",
  "ADMIN",
  "SUPER_ADMIN",
];

// =====================================================
// APP INSTALLATION APIs
// Each account can manage its own installation
// =====================================================

router.post(
  "/register",
  requireAuthenticatedRole(APP_ROLES, "user_id", false),
  installationController.registerInstallation,
);

router.put(
  "/:installationId",
  requireAuthenticatedRole(APP_ROLES, "user_id", false),
  installationController.updateMyInstallation,
);

router.get(
  "/mine",
  requireAuthenticatedRole(APP_ROLES, "user_id", false),
  installationController.getMyInstallations,
);

// =====================================================
// ADMIN INSTALLATION APIs
// =====================================================

router.get(
  "/",
  requireAuthenticatedRole(["ADMIN", "SUPER_ADMIN"], "user_id", false),
  installationController.getAllInstallations,
);

router.get(
  "/mobile/:mobileNumber",
  requireAuthenticatedRole(["ADMIN", "SUPER_ADMIN"], "user_id", false),
  installationController.getInstallationsByMobile,
);

router.get(
  "/:id",
  requireAuthenticatedRole(["ADMIN", "SUPER_ADMIN"], "user_id", false),
  installationController.getInstallationById,
);

router.patch(
  "/:id/status",
  requireAuthenticatedRole(["ADMIN", "SUPER_ADMIN"], "user_id", false),
  installationController.updateInstallationStatus,
);

// =====================================================
// EXPORT ROUTER
// =====================================================

module.exports = router;
