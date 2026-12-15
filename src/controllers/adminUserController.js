const { logException } = require("../utils/exceptionLogger.js");
const pool = require("../../db");
const AdminUser = require("../models/AdminUser");
const Notification = require("../models/Notification");
const {
  notifyCustomerRegistered,
} = require("../services/mobileAdminNotificationService");
const { sendPushNotification } = require("../services/fcmService");
const generateUserId = require("../utils/generatedUserId");
const clean = (val) =>
  val && String(val).trim() !== "" ? String(val).trim() : null;
const { sendSMS } = require("../services/smsService");
const crypto = require("crypto");
const { ROLE_IDS_BY_NAME } = require("../utils/userRoles");
const generateToken = require("../utils/generateToken");
const generatePassword = (length = 8) => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

  const bytes = crypto.randomBytes(length);

  return Array.from(bytes, (byte) => chars[byte % chars.length]).join("");
};

// --------------------------------------------------
// ROLE PERMISSIONS
// --------------------------------------------------
const ROLE_PERMISSIONS = {
  SUPER_ADMIN: ["SUPER_ADMIN", "ADMIN", "VENDOR", "RESELLER", "CUSTOMER"],
  ADMIN: ["ADMIN", "VENDOR", "RESELLER", "CUSTOMER"],
  VENDOR: ["VENDOR", "RESELLER", "CUSTOMER"],
  RESELLER: ["RESELLER", "CUSTOMER"],
  CUSTOMER: [],
};

// --------------------------------------------------
// CREATE USER
// --------------------------------------------------
const createUser = async (req, res) => {
  const client = await pool.connect();

  try {
    // 🔍 ADD THE LOG RIGHT HERE:
    console.log("🔥 LIVE SERVER RECEIVED BODY:", req.body);
    const {
      firstName,
      lastName,
      username,
      mobileNo,
      role,
      email,
      address,
      city,
      state,
      pincode,
      subscription,
      hubid,
      bankAccountNumber,
      ifscCode,
      bankHolderName,
      bankName,
      contactPersonName,
      contactPersonNumber,
      referralBenefit,
      // Creator information sent from frontend
      creatorRole,
      creatorUserId,
    } = req.body;
    console.log("========================================");
    console.log("CREATE USER REQUEST BODY");
    console.log(JSON.stringify(req.body, null, 2));
    console.log("========================================");
    // --------------------------------------------------
    // REQUIRED FIELDS
    // --------------------------------------------------
    if (!firstName || !username || !mobileNo || !role) {
      return res.status(400).json({
        success: false,
        message: "firstName, username, mobileNo and role are required",
      });
    }

    // --------------------------------------------------
    // CREATOR INFORMATION
    // No JWT is used.
    // Frontend sends creatorRole + creatorUserId.
    // --------------------------------------------------
    if (!creatorRole || !creatorUserId) {
      return res.status(400).json({
        success: false,
        message: "creatorRole and creatorUserId are required",
      });
    }

    const normalizedCreatorRole = String(creatorRole).trim().toUpperCase();

    const targetRole = String(role).trim().toUpperCase();

    const normalizedCreatorUserId = String(creatorUserId).trim();

    // --------------------------------------------------
    // VALIDATE TARGET ROLE
    // --------------------------------------------------
    if (!Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, targetRole)) {
      return res.status(400).json({
        success: false,
        message: "Invalid role",
      });
    }

    // --------------------------------------------------
    // VALIDATE CREATOR ROLE
    // --------------------------------------------------
    if (
      !Object.prototype.hasOwnProperty.call(
        ROLE_PERMISSIONS,
        normalizedCreatorRole,
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid creator role",
      });
    }

    // --------------------------------------------------
    // CHECK CREATOR PERMISSION

    if (!ROLE_PERMISSIONS[normalizedCreatorRole].includes(targetRole)) {
      return res.status(403).json({
        success: false,
        message: `${normalizedCreatorRole} cannot create ${targetRole}`,
      });
    }

    // --------------------------------------------------
    // VERIFY CREATOR EXISTS
    // --------------------------------------------------
    const creatorResult = await client.query(
      `
      SELECT
        user_id,
        role,
        is_active
      FROM user_login
      WHERE user_id = $1
      LIMIT 1
      `,
      [normalizedCreatorUserId],
    );

    if (creatorResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Creator user not found",
      });
    }

    const creator = creatorResult.rows[0];

    // --------------------------------------------------
    // VERIFY CREATOR ROLE MATCHES DATABASE
    // --------------------------------------------------
    if (Number(creator.role) !== ROLE_IDS_BY_NAME[normalizedCreatorRole]) {
      return res.status(403).json({
        success: false,
        message: "Creator role does not match the selected creator user",
      });
    }

    // --------------------------------------------------
    // CREATOR MUST BE ACTIVE
    // --------------------------------------------------
    if (!creator.is_active) {
      return res.status(403).json({
        success: false,
        message: "Creator account is inactive",
      });
    }
    // --------------------------------------------------
    // VALIDATE VENDOR HUB
    // --------------------------------------------------

    const selectedHubId = targetRole === "VENDOR" ? clean(hubid) : null;

    if (targetRole === "VENDOR" && !selectedHubId) {
      return res.status(400).json({
        success: false,
        message: "Please select a hub for the vendor",
      });
    }
    // --------------------------------------------------
    // VALIDATE REFERRAL BENEFIT
    // --------------------------------------------------
    // const referralValue =
    //   targetRole === "CUSTOMER" ? 5 : Number(referralBenefit);
    const referralValue =
      targetRole === "CUSTOMER"
        ? 5
        : referralBenefit === undefined ||
            referralBenefit === null ||
            referralBenefit === ""
          ? null
          : Number(referralBenefit);

    if (
      targetRole === "VENDOR" &&
      (!Number.isInteger(referralValue) ||
        referralValue < 10 ||
        referralValue > 20)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Vendor referral benefit must be a whole number between 10 and 20.",
      });
    }

    if (
      targetRole === "RESELLER" &&
      (!Number.isInteger(referralValue) ||
        referralValue < 5 ||
        referralValue > 20)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Reseller referral benefit must be a whole number between 5 and 20.",
      });
    }
    // --------------------------------------------------
    // CHECK USERNAME
    // --------------------------------------------------
    // const existingUsername = await AdminUser.findByUsername(username);
    // --------------------------------------------------
    // CHECK USERNAME
    // --------------------------------------------------
    const loginUsername = [firstName, lastName]
      .filter(Boolean)
      .join(" ")
      .trim();

    const existingUsername = await AdminUser.findByUsername(loginUsername);

    if (existingUsername) {
      return res.status(409).json({
        success: false,
        message: "Username already exists",
      });
    }

    // --------------------------------------------------
    // CHECK MOBILE NUMBER
    // --------------------------------------------------
    const existingMobile = await AdminUser.findByMobile(mobileNo);

    if (existingMobile) {
      return res.status(409).json({
        success: false,
        message: "Mobile number already exists",
      });
    }

    // --------------------------------------------------
    // CHECK EMAIL
    // --------------------------------------------------
    if (email) {
      const existingEmail = await AdminUser.findByEmail(email);

      if (existingEmail) {
        return res.status(409).json({
          success: false,
          message: "Email already exists",
        });
      }
    }

    // --------------------------------------------------
    // GENERATE USER ID
    // --------------------------------------------------
    const userId = await generateUserId(targetRole);

    // const generatedPassword = "123456";
    const generatedPassword = generatePassword();
    await client.query("BEGIN");

    const user = await AdminUser.createUser(
      client,
      {
        userId,
        // username,
        // username: [firstName, lastName].filter(Boolean).join(" ").trim(),
        username: loginUsername,
        mobileNo: clean(mobileNo),
        password: generatedPassword,
        role: targetRole,
        isActive: 1,

        createdBy: normalizedCreatorRole,

        assignedBy: normalizedCreatorUserId,

        relationshipType: targetRole,
      },
      {
        userId,
        firstName: clean(firstName),
        lastName: clean(lastName),
        email: clean(email),
        address: clean(address),
        city: clean(city),
        state: clean(state),
        pincode: clean(pincode),
        subscription: clean(subscription),
        mobile: clean(mobileNo),
        // ADDED: Hub assignment only for vendor
        hubid: selectedHubId,
        // ✅ Add these lines here:
        bankAccountNumber: clean(bankAccountNumber),
        ifscCode: clean(ifscCode)?.toUpperCase(),
        bankHolderName: clean(bankHolderName),
        bankName: clean(bankName),
        contactPersonName: clean(contactPersonName),
        contactPersonNumber: clean(contactPersonNumber),
        referralBenefit: referralValue,
      },
    );
    console.log("========================================");
    console.log("INFO DATA SENT TO USER_INFO");
    console.log(
      JSON.stringify(
        {
          userId,
          firstName: clean(firstName),
          lastName: clean(lastName),
          email: clean(email),
          address: clean(address),
          city: clean(city),
          state: clean(state),
          pincode: clean(pincode),
          subscription: clean(subscription),
          mobile: clean(mobileNo),
          bankAccountNumber: clean(bankAccountNumber),
          ifscCode: clean(ifscCode)?.toUpperCase(),
          bankHolderName: clean(bankHolderName),
          bankName: clean(bankName),
          contactPersonName: clean(contactPersonName),
          contactPersonNumber: clean(contactPersonNumber),
          referralBenefit: referralValue,
        },
        null,
        2,
      ),
    );
    console.log("========================================");
    await client.query("COMMIT");

    // ADDED: Notify the creator when a user is created.
    try {
      const createdUserName = [user.info.first_name, user.info.last_name]
        .filter(Boolean)
        .join(" ");

      await Notification.createNotification({
        userId: normalizedCreatorUserId,
        title: "User Created Successfully",
        message: `${createdUserName || user.login.username} (${targetRole}) has been created successfully.`,
        type: "USER",
        referenceId: null,
      });
    } catch (notificationError) {
      void logException(notificationError);
      console.error(
        "User creation notification failed:",
        notificationError.message,
      );
    }

    if (targetRole === "CUSTOMER") {
      try {
        await notifyCustomerRegistered({
          userId: user.login.user_id,
          customerName: [user.info.first_name, user.info.last_name]
            .filter(Boolean)
            .join(" "),
          mobileNumber: user.login.mobile_no,
        });
      } catch (notificationError) {
        await logException(notificationError);
      }
    }

    let smsSent = false;

    const smsRoles = ["ADMIN", "VENDOR", "RESELLER"];

    if (smsRoles.includes(targetRole)) {
      try {
        const templateId = process.env.SMS_PASSWORD_TEMPLATE_ID;

        if (!templateId) {
          throw new Error("SMS_PASSWORD_TEMPLATE_ID is missing from .env");
        }

        const passwordMessage =
          `We are delighted to have you with us. Your account for managanuga has been created successfully.\n` +
          `User ID: ${userId}\n` +
          `Password: ${generatedPassword}\n` +
          `For your peace of mind, we recommend updating your password after your first login.\n` +
          `managanuga`;

        const smsResponse = await sendSMS(
          clean(mobileNo),
          passwordMessage,
          templateId,
        );

        console.log(
          `${targetRole} registration SMS provider response:`,
          smsResponse,
        );

        smsSent = true;
      } catch (smsError) {
        void logException(smsError);
        console.error(
          `${targetRole} created, but registration SMS failed:`,
          smsError.message,
        );
      }
    }

    return res.status(201).json({
      success: true,
      message: `${targetRole} created successfully`,
      smsSent,

      data: {
        userId: user.login.user_id,
        username: user.login.username,
        role: targetRole,

        firstName: user.info.first_name,
        lastName: user.info.last_name,
        email: user.info.email,

        mobileNo: user.login.mobile_no,

        address: user.info.address,
        city: user.info.city,
        state: user.info.state,
        pincode: user.info.pincode,
        // ADDED: Return assigned hub ID
        hubid: user.info.hubid ?? null,
        subscription: user.info.subscription,
        referralBenefit: user.info.referral_benefit,
        // Add these lines back into your response object:
        bankAccountNumber: user.info.bank_account_no,
        ifscCode: user.info.ifsc_code,
        bankHolderName: user.info.bank_holder_name,
        bankName: user.info.bank_name,
        contactPersonName: user.info.contact_person_name,
        contactPersonNumber: user.info.contact_person_mobile,

        isActive: user.login.is_active,

        // Creator relationship
        createdBy: user.login.created_by,
        assignedBy: user.login.assigned_by,
        relationshipType: user.login.relationship_type,

        createdAt: user.login.created_at,
      },
    });
  } catch (error) {
    void logException(error);
    // --------------------------------------------------
    // ROLLBACK
    // --------------------------------------------------
    await client.query("ROLLBACK");
    // Prevent duplicate active vendor hub assignment
    if (
      error.code === "23505" &&
      error.message === "This hub is already assigned to another active vendor"
    ) {
      return res.status(409).json({
        success: false,
        message: error.message,
      });
    }
    if (
      error.code === "P0001" &&
      [
        "Hub selection is required for vendor",
        "Invalid or inactive hub selected",
      ].includes(error.message)
    ) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }
    console.error("Create user error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to create user",
      error: error.message,
    });
  } finally {
    client.release();
  }
};

const createAdminLoginNotification = async (userId) => {
  if (!userId) return;

  try {
    const title = "Login Successful";
    const message = "You have successfully logged in to Mana Ganuga.";

    // Save the in-app notification.
    const notification = await Notification.createNotification({
      userId,
      title,
      message,
      type: "LOGIN",
    });

    // Send a push notification when an FCM token is available.
    const result = await pool.query(
      `SELECT fcm_token
       FROM user_login
       WHERE user_id = $1
       LIMIT 1`,
      [userId],
    );

    const fcmToken = result.rows[0]?.fcm_token;

    if (fcmToken) {
      try {
        await sendPushNotification({
          fcmToken,
          title,
          body: message,
          data: {
            notificationId: String(notification.id),
            userId: String(userId),
            type: "LOGIN",
          },
        });
      } catch (pushError) {
        void logException(pushError);
        console.error("Login push notification failed:", pushError.message);
      }
    }
  } catch (error) {
    void logException(error);
    // Notification errors must not block a successful login.
    console.error("Login notification failed:", error.message);
  }
};

// --------------------------------------------------
//   GET Users by User ID (all users,vendor & reseller users)
// --------------------------------------------------

const getUsersByUserId = async (req, res) => {
  try {
    const userId = String(req.query.userId || "").trim();
    const roleId = Number(req.query.roleId);

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "userId is required",
      });
    }

    if (![1, 2, 3, 4].includes(roleId)) {
      return res.status(400).json({
        success: false,
        message: "A valid user role ID is required",
      });
    }

    const users = await AdminUser.getUsersByUserId(userId, roleId);

    console.log("USERS RETURNED:", users.length);
    console.log("USERS DATA:", users);

    return res.status(200).json({
      success: true,
      count: users.length,
      data: users,
    });
  } catch (error) {
    void logException(error);
    console.error("Get users by user ID error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch users",
      error: error.message,
    });
  }
};

// --------------------------------------------------
// GET ALL CUSTOMERS FOR ADMIN DASHBOARD
// --------------------------------------------------
const getAdminCustomers = async (req, res) => {
  try {
    const adminUserId = String(
      req.authenticatedUser?.id || "",
    ).trim();

    if (!adminUserId) {
      return res.status(401).json({
        success: false,
        message: "Authenticated admin user not found",
      });
    }

    const customers = await AdminUser.getAdminCustomers();

    return res.status(200).json({
      success: true,
      data: customers,
    });
  } catch (error) {
    void logException(error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch customers",
    });
  }
};

// --------------------------------------------------
// GET ADMIN DASHBOARD USER STATISTICS
// --------------------------------------------------
const getAdminUserStatistics = async (req, res) => {
  try {
    const adminUserId = String(
      req.authenticatedUser?.id || "",
    ).trim();

    if (!adminUserId) {
      return res.status(401).json({
        success: false,
        message: "Authenticated admin user not found",
      });
    }

    const statistics = await AdminUser.getAdminUserStatistics();

    return res.status(200).json({
      success: true,
      data: statistics,
    });
  } catch (error) {
    void logException(error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch admin dashboard statistics",
    });
  }
};


// --------------------------------------------------
// ACTIVATE / DEACTIVATE USER
// --------------------------------------------------
const updateUserStatus = async (req, res) => {
  try {
    const { userId } = req.params;
    const { isActive } = req.body;

    if (isActive !== 0 && isActive !== 1) {
      return res.status(400).json({
        success: false,
        message: "isActive must be 0 or 1",
      });
    }

    // Convert boolean to SMALLINT (1 = active, 0 = inactive)
    const statusValue = isActive ? 1 : 0;

    const user = await AdminUser.updateStatus(userId, statusValue);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: isActive
        ? "User activated successfully"
        : "User deactivated successfully",
      data: user,
    });
  } catch (error) {
    void logException(error);
    console.error("Update user status error:", error);
    // Handle vendor hub conflict during reactivation
    if ([400, 409].includes(error.statusCode)) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: "Failed to update user status",
      error: error.message,
    });
  }
};
// --------------------------------------------------
// LOGIN USER (Dashboard Admin / Staff / Reseller / Vendor)
// --------------------------------------------------
const loginUser = async (req, res) => {
  const client = await pool.connect();

  try {
    const { email, username, password } = req.body;
    const identifier = (email || username || "").trim();

    if (!identifier || !password) {
      return res.status(400).json({
        success: false,
        message: "Email/Username and password are required",
      });
    }

    // Lookup matching account in user_login joined with user_info
    const result = await client.query(
      `
      SELECT 
        l.user_id,
        l.username,
        l.mobile_no,
        l.password,
        ur.role_name AS role,
        l.is_active,
        i.first_name,
        i.last_name,
        i.email,
        i.referral_code
      FROM user_login l
      LEFT JOIN user_info i ON l.user_id = i.user_id
      LEFT JOIN lkp_user_roles ur ON ur.id = l.role
      WHERE LOWER(i.email) = LOWER($1) 
         OR LOWER(l.username) = LOWER($1) 
         OR l.mobile_no = $1
      LIMIT 1
      `,
      [identifier],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const user = result.rows[0];

    if (!user.is_active) {
      return res.status(403).json({
        success: false,
        message: "Account is inactive. Please contact administrator.",
      });
    }

    // Direct password match (or hash check if hashed)
    if (user.password !== password) {
      return res.status(400).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    delete user.password;
    // Generate JWT using the PUBLIC ManaGanuga user ID.
    const token = generateToken({
      id: user.user_id,
      mobile: user.mobile_no,
    });
    // Create notification after successful login.
    // await createAdminLoginNotification(user.user_id);

    return res.status(200).json({
      success: true,
      message: "Login successful",
      token,
      data: user,
    });
  } catch (error) {
    void logException(error);
    console.error("Dashboard login error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to login",
      error: error.message,
    });
  } finally {
    client.release();
  }
};
// --------------------------------------------------
// UPDATE USER PROFILE
// --------------------------------------------------
const updateUser = async (req, res) => {
  const client = await pool.connect();
  try {
    const { userId } = req.params;
    const {
      firstName,
      lastName,
      email,
      mobileNo,
      role,
      address,
      city,
      state,
      pincode,
      subscription,
      isActive,
      hubid,
      bankAccountNumber,
      ifscCode,
      bankHolderName,
      bankName,
      contactPersonName,
      contactPersonNumber,
      referralBenefit,
    } = req.body;
    console.log("CREATE USER BANK/CONTACT BODY:", {
      bankAccountNumber,
      ifscCode,
      bankHolderName,
      bankName,
      contactPersonName,
      contactPersonNumber,
    });

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "userId is required",
      });
    }
    // Missing referral benefit is valid for roles that don't use it.
    const normalizedReferralBenefit =
      referralBenefit === undefined ||
      referralBenefit === null ||
      referralBenefit === ""
        ? null
        : Number(referralBenefit);

    // Reject invalid supplied values, but allow null.
    if (
      normalizedReferralBenefit !== null &&
      !Number.isFinite(normalizedReferralBenefit)
    ) {
      return res.status(400).json({
        success: false,
        message: "referralBenefit must be a valid number",
      });
    }
    await client.query("BEGIN");

    const updatedUser = await AdminUser.updateUser(client, userId, {
      firstName: clean(firstName),
      lastName: clean(lastName),
      email: clean(email),
      mobileNo: clean(mobileNo),
      role: clean(role),
      address: clean(address),
      city: clean(city),
      state: clean(state),
      pincode: clean(pincode),
      // ADDED: Preserve existing hub if not supplied
      hubid: hubid === undefined ? undefined : clean(hubid),
      subscription: clean(subscription),
      isActive,
      bankAccountNumber: clean(bankAccountNumber),
      ifscCode: clean(ifscCode)?.toUpperCase(),
      bankHolderName: clean(bankHolderName),
      bankName: clean(bankName),
      contactPersonName: clean(contactPersonName),
      contactPersonNumber: clean(contactPersonNumber),
      referralBenefit: normalizedReferralBenefit,
    });

    if (!updatedUser) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    await client.query("COMMIT");
    // Notify the user who was updated.
    try {
      await Notification.createNotification({
        userId: userId,
        title: "User Updated Successfully",
        message: "Your user profile has been updated successfully.",
        type: "USER",
        referenceId: null,
      });
    } catch (notificationError) {
      void logException(notificationError);
      console.error(
        "User update notification failed:",
        notificationError.message,
      );
    }

    return res.status(200).json({
      success: true,
      message: "User profile updated successfully",
      data: updatedUser,
    });

  } catch (error) {
    void logException(error);

    await client.query("ROLLBACK");

    console.error("Update user error:", error);

  
    // Handle invalid or already assigned vendor hub
    if ([400, 409].includes(error.statusCode)) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Failed to update user",
      error: error.message,
    });
  } finally {
    client.release();
  }
};

// --------------------------------------------------
// DELETE USER PROFILE
// --------------------------------------------------
const deleteUser = async (req, res) => {
  const client = await pool.connect();
  try {
    const { userId } = req.params;

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "userId is required",
      });
    }

    await client.query("BEGIN");

    const deletedUser = await AdminUser.deleteUser(client, userId);

    if (!deletedUser) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    await client.query("COMMIT");

    try {
      const creatorUserId = req.body?.creatorUserId;

      if (creatorUserId) {
        await Notification.createNotification({
          userId: String(creatorUserId).trim(),
          title: "User Deleted Successfully",
          message: `User ${userId} has been deleted successfully.`,
          type: "USER",
          referenceId: null,
        });
      }
    } catch (notificationError) {
      void logException(notificationError);
      console.error(
        "User deletion notification failed:",
        notificationError.message,
      );
    }

    return res.status(200).json({
      success: true,
      message: "User deleted successfully",
      data: deletedUser,
    });
  } catch (error) {
    void logException(error);
    await client.query("ROLLBACK");
    console.error("Delete user error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to delete user",
      error: error.message,
    });
  } finally {
    client.release();
  }
};

module.exports = {
  createUser,
  getUsersByUserId,
  getAdminCustomers,
  getAdminUserStatistics,
  updateUserStatus,
  loginUser,
  updateUser,
  deleteUser,
};
