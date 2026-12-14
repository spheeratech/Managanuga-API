const { logException } = require("../utils/exceptionLogger.js");
const razorpayService = require("../services/razorpayService");
const pool = require("../../db");
const generateUserId = require("../utils/generatedUserId");
const Subscription = require("../models/Subscription");
const Membership = require("../models/Membership");
const Notification = require("../models/Notification");
const {
  notifyCustomerRegistered,
  notifySubscriptionActivated,
} = require("../services/mobileAdminNotificationService");

const {
  savePendingReferral,
} = require("../services/pendingCustomerReferralStore");
const notifySubscriptionAdmin = async ({ userId, title, message, planId }) => {
  if (!userId) {
    console.warn("Subscription notification skipped: admin user ID missing");
    return;
  }

  try {
    await Notification.createNotification({
      userId,
      title,
      message,
      type: "SUBSCRIPTION",
      referenceId: planId ? Number(planId) : null,
    });
  } catch (error) {
    void logException(error);
    // Notification failure should not undo a successful plan action.
    console.error("Failed to create subscription notification:", error);
  }
};
const getSubscriptionPlans = async (req, res) => {
  try {
    const plans = await Subscription.getPlans();

    res.status(200).json({
      success: true,
      plans,
    });
  } catch (error) {
    void logException(error);
    console.error("Subscription Plans Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch subscription plans",
    });
  }
};

const getMyMembership = async (req, res) => {
  try {
    const { userId } = req.query;

    const membership = await Membership.getActiveMembership(userId);

    res.status(200).json({
      success: true,
      membership,
    });
  } catch (error) {
    void logException(error);
    console.error("Get Membership Error:", error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

const acceptSubscriptionTerms = async (req, res) => {
  try {
    const { userId } = req.body;

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "userId is required",
      });
    }

    const membership = await Membership.acceptTerms(userId);

    res.status(200).json({
      success: true,
      message: "Subscription terms accepted",
      membership,
    });
  } catch (error) {
    void logException(error);
    console.error("Accept Subscription Terms Error:", error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
const getAdminSubscriptionPlans = async (req, res) => {
  try {
    const plans = await Subscription.getAdminPlans();

    res.status(200).json({
      success: true,
      plans,
    });
  } catch (error) {
    void logException(error);
    console.error("Admin Subscription Plans Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch subscription plans",
      error: error.message,
    });
  }
};
const createSubscriptionPlan = async (req, res) => {
  try {
    const {
      plan_name,
      plan_price,
      wallet_bonus,
      monthly_claim,
      discount_percentage,
      monthly_limit_litres,
      validity_months,
      description,
      display_order,
    } = req.body;

    // Validation
    if (
      !plan_name ||
      plan_price === undefined ||
      validity_months === undefined
    ) {
      return res.status(400).json({
        success: false,
        message: "plan_name, plan_price and validity_months are required",
      });
    }

    const plan = await Subscription.createPlan({
      plan_name,
      plan_price,
      wallet_bonus,
      monthly_claim,
      discount_percentage,
      monthly_limit_litres,
      validity_months,
      description,
      display_order,
    });
    const { performedByUserId } = req.body;

    await notifySubscriptionAdmin({
      userId: performedByUserId,
      title: "Subscription Plan Created",
      message: `Subscription plan "${plan.plan_name}" was created successfully.`,
      planId: plan.id,
    });
    res.status(201).json({
      success: true,
      message: "Subscription plan created successfully",
      plan,
    });
  } catch (error) {
    void logException(error);
    console.error("Create Subscription Plan Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to create subscription plan",
      error: error.message,
    });
  }
};
// =====================================================
// ADMIN: UPDATE SUBSCRIPTION PLAN
// =====================================================

const updateSubscriptionPlan = async (req, res) => {
  try {
    const { planId } = req.params;

    const {
      plan_name,
      plan_price,
      wallet_bonus,
      monthly_claim,
      discount_percentage,
      monthly_limit_litres,
      validity_months,
      description,
      display_order,
      performedByUserId,
    } = req.body;

    if (!planId) {
      return res.status(400).json({
        success: false,
        message: "planId is required",
      });
    }

    const plan = await Subscription.updatePlan(planId, {
      plan_name,
      plan_price,
      wallet_bonus,
      monthly_claim,
      discount_percentage,
      monthly_limit_litres,
      validity_months,
      description,
      display_order,
    });

    await notifySubscriptionAdmin({
      userId: performedByUserId,
      title: "Subscription Plan Updated",
      message: `Subscription plan "${plan.plan_name}" was updated successfully.`,
      planId: plan.id,
    });

    return res.status(200).json({
      success: true,
      message: "Subscription plan updated successfully",
      plan,
    });
  } catch (error) {
    void logException(error);

    console.error("Update Subscription Plan Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update subscription plan",
      error: error.message,
    });
  }
};
const verifySubscriptionPayment = async (req, res) => {
  const client = await pool.connect();

  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      plan,
      first_name,
      last_name,
      phone,
      email,
      address,
      city,
      state,
      pincode,
      amount,
    } = req.body;

    // =====================================================
    // 1. VALIDATE PAYMENT DETAILS
    // =====================================================

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: "Payment details are required",
      });
    }

    // =====================================================
    // 2. VALIDATE CUSTOMER DETAILS
    // =====================================================

    if (!first_name || !last_name || !phone) {
      return res.status(400).json({
        success: false,
        message: "First name, last name and phone are required",
      });
    }

    if (!plan || plan === "None") {
      return res.status(400).json({
        success: false,
        message: "Valid subscription plan is required",
      });
    }

    // =====================================================
    // 3. VERIFY RAZORPAY PAYMENT
    // =====================================================

    const isValid = razorpayService.verifyPaymentSignature(
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    );

    if (!isValid) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment signature",
      });
    }

    console.log("Subscription payment verified successfully");

    console.log("Plan:", plan);
    console.log("Payment ID:", razorpay_payment_id);

    // =====================================================
    // 4. START DATABASE TRANSACTION
    // =====================================================

    await client.query("BEGIN");

    // =====================================================
    // 5. CHECK WHETHER CUSTOMER ALREADY EXISTS
    // =====================================================
    const existingUser = await client.query(
      `
  SELECT *
  FROM public.fun_web_verify_subscription_payment_get_existing_user($1)
  `,
      [phone],
    );

    let userId;

    // =====================================================
    // CASE 1: EXISTING CUSTOMER
    // =====================================================

    if (existingUser.rows.length > 0) {
      const user = existingUser.rows[0];

      userId = user.user_id;

      console.log("Existing customer found:", userId);

      // Make account CUSTOMER and active
      await client.query(
        `
  SELECT public.fun_web_verify_subscription_payment_update_user_login($1)
  `,
        [userId],
      );

      // ===================================================
      // CHECK USER_INFO
      // ===================================================

      const userInfoCheck = await client.query(
        `
  SELECT *
  FROM public.fun_web_verify_subscription_payment_check_user_info($1)
  `,
        [userId],
      );

      // ===================================================
      // UPDATE EXISTING USER_INFO
      // ===================================================

      if (userInfoCheck.rows.length > 0) {
        await client.query(
          `
  SELECT public.fun_web_verify_subscription_payment_update_user_info(
    $1,$2,$3,$4,$5,$6,$7,$8,$9
  )
  `,
          [
            first_name,
            last_name,
            email || null,
            address || null,
            city || null,
            state || null,
            pincode || null,
            plan,
            userId,
          ],
        );

        console.log("Existing customer subscription updated:", userId);
      }

      // ===================================================
      // CREATE USER_INFO IF MISSING
      // ===================================================
      else {
        await client.query(
          `
    SELECT public.fun_web_verify_subscription_payment_insert_user_info(
      $1,$2,$3,$4,$5,$6,$7,$8,$9
    )
    `,
          [
            userId,
            first_name,
            last_name,
            email || null,
            address || null,
            city || null,
            state || null,
            pincode || null,
            plan,
          ],
        );

        console.log("Missing user_info created:", userId);
      }
    }

    // =====================================================
    // CASE 2: NEW CUSTOMER
    // =====================================================
    else {
      console.log("New customer. Creating user...");

      // Generate customer ID
      userId = await generateUserId("CUSTOMER");

      console.log("Generated customer ID:", userId);

      // Create username
      let username = `${first_name} ${last_name}`.trim();

      const usernameCheck = await client.query(
        `
  SELECT *
  FROM public.fun_web_verify_subscription_payment_check_username($1)
  `,
        [username],
      );

      if (usernameCheck.rows.length > 0) {
        username = `${first_name} ${last_name} ${phone.slice(-4)}`;
      }

      // Temporary password
      const temporaryPassword = phone;

      // GET CUSTOMER ROLE ID
      // ===================================================
      const customerRoleResult = await client.query(
        `
  SELECT *
  FROM public.fun_web_verify_subscription_payment_get_customer_role()
  `,
      );

      if (customerRoleResult.rows.length === 0) {
        throw new Error("CUSTOMER role not found in lkp_user_roles");
      }

      const customerRoleId = customerRoleResult.rows[0].id;
      // ===================================================
      // INSERT USER_LOGIN
      // Store numeric role ID in the existing role column
      // ===================================================

      await client.query(
        `
  SELECT public.fun_web_verify_subscription_payment_insert_user_login(
    $1,$2,$3,$4,$5
  )
  `,
        [userId, username, phone, temporaryPassword, customerRoleId],
      );

      console.log(
        "New user_login created:",
        userId,
        "Role ID:",
        customerRoleId,
      );

      console.log("New user_login created:", userId);

      // ===================================================
      // INSERT USER_INFO
      // ===================================================

      await client.query(
        `
  SELECT public.fun_web_verify_subscription_payment_insert_user_info(
    $1,$2,$3,$4,$5,$6,$7,$8,$9
  )
  `,
        [
          userId,
          first_name,
          last_name,
          email || null,
          address || null,
          city || null,
          state || null,
          pincode || null,
          plan,
        ],
      );

      console.log("New user_info created:", userId);
    }

    // =====================================================
    // COMMIT
    // =====================================================

    await client.query("COMMIT");

    console.log("Customer registered successfully:", userId);

    if (existingUser.rows.length === 0) {
      try {
        await notifyCustomerRegistered({
          userId,
          customerName: `${first_name} ${last_name}`.trim(),
          mobileNumber: phone,
        });
      } catch (notificationError) {
        await logException(notificationError);
      }
    }

    // =====================================================
    // RESPONSE
    // =====================================================

    return res.status(200).json({
      success: true,

      message: "Payment verified and customer registered successfully",

      payment: {
        razorpay_order_id,
        razorpay_payment_id,
        plan,
        amount,
      },

      customer: {
        user_id: userId,
        first_name,
        last_name,
        phone,
        email: email || null,
        address: address || null,
        city: city || null,
        state: state || null,
        pincode: pincode || null,
        role: "CUSTOMER",
        subscription: plan,
      },
    });
  } catch (error) {
    void logException(error);
    // =====================================================
    // ROLLBACK
    // =====================================================

    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      void logException(rollbackError);
      console.error("Rollback error:", rollbackError);
    }

    console.error("Verify Subscription Payment Error:", error);

    return res.status(500).json({
      success: false,
      message:
        error?.detail ||
        error?.message ||
        "Payment verification failed and customer was not created",
    });
  } finally {
    client.release();
  }
};
const createSubscriptionOrder = async (req, res) => {
  try {
    const { amount, plan, customer_name, customer_phone, customer_email } =
      req.body;

    if (!amount || !plan || !customer_name || !customer_phone) {
      return res.status(400).json({
        success: false,
        message: "Amount, plan, customer name and phone are required",
      });
    }

    console.log("Creating subscription Razorpay order...");
    console.log("Plan:", plan);
    console.log("Amount:", amount);

    const order = await razorpayService.createRazorpayOrder(amount);

    console.log("Razorpay order created:", order.id);

    res.status(200).json({
      success: true,
      key_id: process.env.RAZORPAY_KEY_ID,
      order_id: order.id,
      amount: order.amount,
      currency: order.currency,
      plan,
      customer_name,
      customer_phone,
      customer_email: customer_email || "",
    });
  } catch (error) {
    void logException(error);
    console.error("Create Subscription Order Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to create subscription order",
      error: error.message,
    });
  }
};
const assignSubscriptionToCustomer = async (req, res) => {
  try {
    const { userId } = req.params;
    const { planName } = req.body;

    if (!userId || !planName) {
      return res.status(400).json({
        success: false,
        message: "userId and planName are required",
      });
    }

    const customer = await Subscription.assignSubscription(userId, planName);

    try {
      await notifySubscriptionActivated({
        userId: customer?.user_id || userId,
        customerName:
          customer?.full_name ||
          [customer?.first_name, customer?.last_name]
            .filter(Boolean)
            .join(" ") ||
          "Customer",
        planName:
          customer?.plan_name || customer?.subscription || planName,
        activationEventId: `ASSIGNMENT:${userId}:${planName}`,
        referenceId: null,
        details: customer?.expiry_date
          ? `Valid until: ${customer.expiry_date}`
          : undefined,
      });
    } catch (notificationError) {
      await logException(notificationError);
    }

    res.status(200).json({
      success: true,
      message: "Subscription assigned successfully",
      customer,
    });
  } catch (error) {
    void logException(error);
    console.error("Assign Subscription Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to assign subscription",
      error: error.message,
    });
  }
};
const toggleSubscriptionPlanStatus = async (req, res) => {
  try {
    const { planId } = req.params;
    const { performedByUserId } = req.body;
    if (!planId) {
      return res.status(400).json({
        success: false,
        message: "planId is required",
      });
    }

    const plan = await Subscription.togglePlanStatus(planId);
    const isActive = Number(plan.is_active) === 1;

    await notifySubscriptionAdmin({
      userId: performedByUserId,
      title: isActive
        ? "Subscription Plan Activated"
        : "Subscription Plan Deactivated",
      message: `Subscription plan "${plan.plan_name}" was ${
        isActive ? "activated" : "deactivated"
      } successfully.`,
      planId: plan.id,
    });
    res.status(200).json({
      success: true,
      message: plan.is_active
        ? "Subscription plan activated successfully"
        : "Subscription plan deactivated successfully",
      plan,
    });
  } catch (error) {
    void logException(error);
    console.error("Toggle Subscription Plan Error:", error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
const deleteSubscriptionPlan = async (req, res) => {
  try {
    const { planId } = req.params;
    const { performedByUserId } = req.body;
    if (!planId) {
      return res.status(400).json({
        success: false,
        message: "planId is required",
      });
    }

    const deletedPlan = await Subscription.deletePlan(planId);
    await notifySubscriptionAdmin({
      userId: performedByUserId,
      title: "Subscription Plan Deleted",
      message: `Subscription plan "${deletedPlan.plan_name}" was deleted successfully.`,
      planId: deletedPlan.id,
    });
    res.status(200).json({
      success: true,
      message: "Subscription plan deleted successfully",
      plan: deletedPlan,
    });
  } catch (error) {
    void logException(error);
    console.error("Delete Subscription Plan Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to delete subscription plan",
      error: error.message,
    });
  }
};
const validateReferralCode = async (req, res) => {
  try {
    const { referralCode, userId } = req.body;

    if (!referralCode || !referralCode.trim()) {
      return res.status(400).json({
        success: false,
        valid: false,
        message: "Referral code is required",
      });
    }

    if (!userId) {
      return res.status(400).json({
        success: false,
        valid: false,
        message: "userId is required",
      });
    }

    const referralResult = await pool.query(
      `
  SELECT *
  FROM public.fun_mob_validate_referral_code($1)
  `,
      [referralCode.trim()],
    );

    const referrer = referralResult.rows[0];

    if (!referrer) {
      return res.status(400).json({
        success: false,
        valid: false,
        message: "Invalid referral code",
      });
    }

    // Resolve the current user so self-referral can be rejected.
    const currentUserResult = await pool.query(
      `
  SELECT *
  FROM public.fun_mob_validate_referral_code_current_user($1)
  `,
      [String(userId).trim()],
    );

    if (currentUserResult.rows.length === 0) {
      return res.status(400).json({
        success: false,
        valid: false,
        message: "Invalid user",
      });
    }

    if (
      String(referrer.user_id).trim().toUpperCase() ===
      String(userId).trim().toUpperCase()
    ) {
      return res.status(400).json({
        success: false,
        valid: false,
        message: "You cannot use your own referral code",
      });
    }
    savePendingReferral(userId, referrer.referral_code);

    return res.status(200).json({
      success: true,
      valid: true,
      message: "Referral code is valid",
      referralCode: referrer.referral_code,
    });
  } catch (error) {
    void logException(error);
    console.error("Validate Referral Code Error:", error);

    return res.status(500).json({
      success: false,
      valid: false,
      message: "Failed to validate referral code",
    });
  }
};
const getMembershipWallet = async (req, res) => {
  try {
    const userId =
      req.authenticatedUser?.id ||
      req.user?.user_id ||
      req.user?.id ||
      req.query.userId;

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "User ID is required",
      });
    }

    const wallet = await Membership.getMembershipWallet(userId);

    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: "Active membership not found",
      });
    }

    return res.json({
      success: true,
      data: wallet,
    });
  } catch (error) {
    void logException(error);
    console.error("GET MEMBERSHIP WALLET ERROR:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
module.exports = {
  getSubscriptionPlans,
  getMyMembership,
  getAdminSubscriptionPlans,
  acceptSubscriptionTerms,
  createSubscriptionOrder,
  verifySubscriptionPayment,
  createSubscriptionPlan,
  assignSubscriptionToCustomer,
  toggleSubscriptionPlanStatus,
  deleteSubscriptionPlan,
  validateReferralCode,
  getMembershipWallet,
  updateSubscriptionPlan,
};
