const pool = require("../../db");
const { sendPushNotification } = require("../services/fcmService");
// Create notification
const createNotification = async ({
  userId,
  title,
  message,
  type,
  referenceId = null,
}) => {
  const result = await pool.query(
    `
    SELECT * FROM public.fun_util_create_notification(
      $1, $2, $3, $4, $5
    )
    `,
    [userId, title, message, type, referenceId],
  );

  return result.rows[0];
};

// Get user's notifications
const getUserNotifications = async (userId) => {
  const result = await pool.query(
    `
    SELECT * FROM public.fun_util_get_user_notifications($1)
    `,
    [userId],
  );

  return result.rows;
};

// Get unread count
const getUnreadCount = async (userId) => {
  const result = await pool.query(
    `
    SELECT * FROM public.fun_util_get_unread_notification_count($1)
    `,
    [userId],
  );

  return result.rows[0].count;
};

// Mark notification as read
const markAsRead = async (notificationId, userId) => {
  const result = await pool.query(
    `
    SELECT * FROM public.fun_util_mark_notification_as_read($1, $2)
    `,
    [notificationId, userId],
  );

  return result.rows[0];
};

// Mark all notifications as read
const markAllAsRead = async (userId) => {
  const result = await pool.query(
    `
    SELECT * FROM public.fun_util_mark_all_notifications_as_read($1)
    `,
    [userId],
  );

  return result.rows;
};

// Notify all active SUPER_ADMIN users
const notifySuperAdmins = async ({
  title,
  message,
  type = "ORDER_PLACED",
  referenceId = null,
}) => {
  try {
    const result = await pool.query(`
  SELECT * FROM public.fun_util_get_active_super_admins()
`);

    console.log("SUPER_ADMIN QUERY ROW COUNT:", result.rows.length);
    console.log("SUPER_ADMIN QUERY RESULTS:", result.rows);
    console.log(
      "ACTIVE SUPER_ADMINS:",
      result.rows.map((admin) => admin.user_id),
    );

    let notifiedAdmins = 0;
    const failedAdmins = [];

    for (const admin of result.rows) {
      try {
        // Create in-app notification for each SUPER_ADMIN
        const notification = await createNotification({
          userId: admin.user_id,
          title,
          message,
          type,
          referenceId,
        });

        notifiedAdmins++;

        console.log(
          "ORDER NOTIFICATION CREATED:",
          admin.user_id,
          notification.id,
        );

        // Send push notification if FCM token exists
        if (admin.fcm_token) {
          try {
            await sendPushNotification({
              fcmToken: admin.fcm_token,
              title,
              body: message,
              data: {
                notificationId: String(notification.id),
                userId: String(admin.user_id),
                type: String(type),
                referenceId: String(referenceId || ""),
              },
            });
          } catch (pushError) {
            console.error(
              "SUPER_ADMIN push failed:",
              admin.user_id,
              pushError.message,
            );
          }
        }
      } catch (adminError) {
        failedAdmins.push(admin.user_id);

        console.error(
          "SUPER_ADMIN notification creation failed:",
          admin.user_id,
          adminError.message,
        );
      }
    }

    const response = {
      success: failedAdmins.length === 0,
      notifiedAdmins,
      failedAdmins,
    };

    console.log("SUPER_ADMIN NOTIFICATION RESULT:", response);

    return response;
  } catch (error) {
    console.error("SUPER_ADMIN notification service error:", error);

    return {
      success: false,
      notifiedAdmins: 0,
      error: error.message,
    };
  }
};

module.exports = {
  createNotification,
  getUserNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
  notifySuperAdmins,
};
