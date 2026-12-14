const pool = require("../../db");
const Notification = require("../models/Notification");
const Installation = require("../models/Installation");
const fcmService = require("./fcmService");
const { logException } = require("../utils/exceptionLogger");

const ADMIN_ROLE_NAMES = ["ADMIN", "SUPER_ADMIN"];

const getActiveAdminRecipients = async () => {
  const result = await pool.query(
    `
    SELECT
      ul.id AS user_login_id,
      ul.user_id,
      ul.fcm_token
    FROM public.user_login ul
    INNER JOIN public.lkp_user_roles ur
      ON ur.id = ul.role
    WHERE ul.is_active = 1
      AND ul.deleted_at IS NULL
      AND ul.user_id IS NOT NULL
      AND BTRIM(ul.user_id) <> ''
      AND UPPER(TRIM(ur.role_name)) = ANY($1::text[])
    ORDER BY ul.user_id
    `,
    [ADMIN_ROLE_NAMES],
  );

  return result.rows;
};

const getRecipientTokens = async (recipient) => {
  const tokens = new Set();
  const legacyToken = String(recipient.fcm_token || "").trim();

  if (legacyToken) {
    tokens.add(legacyToken);
  }

  try {
    const installations = await Installation.getInstallationsByUserLoginId(
      recipient.user_login_id,
    );

    for (const installation of installations) {
      const token = String(installation.fcm_token || "").trim();

      if (token) {
        tokens.add(token);
      }
    }
  } catch (error) {
    await logException(error);
  }

  return [...tokens];
};

const notifyMobileAdmins = async ({
  title,
  message,
  type,
  referenceId = null,
  pushData = {},
}) => {
  let recipients;

  try {
    recipients = await getActiveAdminRecipients();
  } catch (error) {
    await logException(error);

    return {
      success: false,
      notifiedAdmins: 0,
      failedAdmins: [],
    };
  }

  let notifiedAdmins = 0;
  const failedAdmins = [];

  for (const recipient of recipients) {
    let notification;

    try {
      notification = await Notification.createNotification({
        userId: recipient.user_id,
        title,
        message,
        type,
        referenceId,
      });

      if (!notification) {
        failedAdmins.push(recipient.user_id);
        continue;
      }

      notifiedAdmins++;
    } catch (error) {
      failedAdmins.push(recipient.user_id);
      await logException(error);
      continue;
    }

    const tokens = await getRecipientTokens(recipient);

    for (const fcmToken of tokens) {
      try {
        await fcmService.sendPushNotification({
          fcmToken,
          title,
          body: message,
          data: {
            ...pushData,
            notificationId: String(notification.id),
            userId: String(recipient.user_id),
            type: String(type),
            referenceId: String(referenceId ?? ""),
          },
        });
      } catch (error) {
        await logException(error);
      }
    }
  }

  return {
    success: failedAdmins.length === 0,
    notifiedAdmins,
    failedAdmins,
  };
};

const notifyCustomerRegistered = ({
  userId,
  customerName,
  mobileNumber,
}) =>
  notifyMobileAdmins({
    title: "New Customer Registered",
    message:
      `Customer: ${customerName || "Name not provided"}\n` +
      `User ID: ${userId}\n` +
      `Mobile: ${mobileNumber || "N/A"}`,
    type: "CUSTOMER_REGISTERED",
  });

const notifySubscriptionActivated = ({
  userId,
  customerName,
  planName,
  subscriptionId,
  referenceId = subscriptionId,
  details,
}) => {
  const detailText = details ? `\nDetails: ${details}` : "";

  return notifyMobileAdmins({
    title: "New Subscription Activated",
    message:
      `Customer: ${customerName || "Customer"}\n` +
      `User ID: ${userId}\n` +
      `Membership: ${planName || "Membership"}${detailText}`,
    type: "SUBSCRIPTION_ACTIVATED",
    referenceId,
  });
};

const notifyOrderPlaced = ({
  internalOrderId,
  publicOrderId,
  customerName,
  mobileNumber,
  products,
  totalAmount,
}) =>
  notifyMobileAdmins({
    title: "New Order Received",
    message:
      `Order ID: ${publicOrderId}\n` +
      `Customer: ${customerName || "Customer"}\n` +
      `Mobile: ${mobileNumber || "N/A"}\n` +
      `Products: ${products || "N/A"}\n` +
      `Total Amount: Rs. ${Number(totalAmount || 0).toFixed(2)}`,
    type: "ORDER_PLACED",
    referenceId: internalOrderId,
    pushData: {
      publicOrderId: String(publicOrderId || ""),
    },
  });

const notifyOrderConfirmed = ({
  internalOrderId,
  publicOrderId,
  customerName,
  mobileNumber,
  confirmedAmount,
}) =>
  notifyMobileAdmins({
    title: "Order Confirmed",
    message:
      `Order ID: ${publicOrderId}\n` +
      `Customer: ${customerName || "Customer"}\n` +
      `Mobile: ${mobileNumber || "N/A"}\n` +
      `Confirmed Amount: Rs. ${Number(confirmedAmount || 0).toFixed(2)}`,
    type: "ORDER_CONFIRMED",
    referenceId: internalOrderId,
    pushData: {
      publicOrderId: String(publicOrderId || ""),
    },
  });

module.exports = {
  getActiveAdminRecipients,
  notifyMobileAdmins,
  notifyCustomerRegistered,
  notifySubscriptionActivated,
  notifyOrderPlaced,
  notifyOrderConfirmed,
};
