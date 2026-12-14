const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../db");
const Installation = require("../src/models/Installation");
const fcmService = require("../src/services/fcmService");
const Notification = require("../src/models/Notification");
const mobileAdminNotifications = require("../src/services/mobileAdminNotificationService");

const administrators = [
  {
    user_login_id: 1,
    user_id: "MGA260801",
    role_name: "ADMIN",
    fcm_token: null,
  },
  {
    user_login_id: 2,
    user_id: "MGSA260801",
    role_name: "SUPER_ADMIN",
    fcm_token: null,
  },
];

const withNotificationStubs = async (
  {
    recipients = administrators,
    installationTokens = {},
    failedTokens = [],
    failedUserIds = [],
  } = {},
  callback,
) => {
  const originalQuery = pool.query;
  const originalGetInstallations =
    Installation.getInstallationsByUserLoginId;
  const originalSendPush = fcmService.sendPushNotification;
  const inserts = [];
  const pushes = [];
  const recipientQueries = [];
  const insertedKeys = new Set();

  pool.query = async (sql, values) => {
    if (sql.includes("FROM public.user_login ul")) {
      recipientQueries.push({ sql, values });
      return { rows: recipients };
    }

    if (sql.includes("fun_mob_create_admin_event_notification")) {
      const [userId, title, message, type, referenceId, eventKey] = values;
      if (failedUserIds.includes(userId)) {
        throw new Error(`Notification insert failed for ${userId}`);
      }

      const uniqueKey = `${userId}:${eventKey}`;
      if (insertedKeys.has(uniqueKey)) {
        return { rows: [] };
      }

      insertedKeys.add(uniqueKey);
      const row = {
        id: inserts.length + 1,
        user_id: userId,
        title,
        message,
        type,
        reference_id: referenceId,
      };
      inserts.push({ values, row });
      return { rows: [row] };
    }

    return { rows: [] };
  };

  Installation.getInstallationsByUserLoginId = async (loginId) =>
    (installationTokens[loginId] || []).map((fcm_token) => ({ fcm_token }));

  fcmService.sendPushNotification = async (payload) => {
    pushes.push(payload);
    if (failedTokens.includes(payload.fcmToken)) {
      throw new Error(`FCM failure for ${payload.fcmToken}`);
    }
    return "sent";
  };

  try {
    return await callback({ inserts, pushes, recipientQueries });
  } finally {
    pool.query = originalQuery;
    Installation.getInstallationsByUserLoginId = originalGetInstallations;
    fcmService.sendPushNotification = originalSendPush;
  }
};

test("customer registration sends app in-app and push notifications to admins", async () => {
  await withNotificationStubs(
    { installationTokens: { 1: ["admin-device"], 2: ["super-device"] } },
    async ({ inserts, pushes }) => {
      await mobileAdminNotifications.notifyCustomerRegistered({
        userId: "MGU26121201",
        customerName: "Ravi Kumar",
        mobileNumber: "9876543210",
      });

      assert.equal(inserts.length, 2);
      assert.equal(pushes.length, 2);
      assert.ok(inserts.every(({ row }) => row.title === "New Customer Registered"));
      assert.ok(
        inserts.every(({ row }) =>
          row.message.includes(
            "Customer: Ravi Kumar\nUser ID: MGU26121201\nMobile: 9876543210",
          ),
        ),
      );
    },
  );
});

test("subscription activation sends the plan and customer details through both channels", async () => {
  await withNotificationStubs(
    { installationTokens: { 1: ["admin-device"], 2: ["super-device"] } },
    async ({ inserts, pushes }) => {
      await mobileAdminNotifications.notifySubscriptionActivated({
        userId: "MGU26121201",
        customerName: "Ravi Kumar",
        planName: "Annual",
        subscriptionId: 31,
        details: "Amount: Rs. 1200.00",
      });

      assert.equal(inserts.length, 2);
      assert.equal(pushes.length, 2);
      assert.ok(
        inserts.every(
          ({ row }) =>
            row.title === "New Subscription Activated" &&
            row.message.includes("Membership: Annual\nDetails: Amount: Rs. 1200.00"),
        ),
      );
    },
  );
});

test("order placement sends products, amount, and the public order ID", async () => {
  await withNotificationStubs(
    { installationTokens: { 1: ["admin-device"], 2: ["super-device"] } },
    async ({ inserts, pushes }) => {
      await mobileAdminNotifications.notifyOrderPlaced({
        internalOrderId: 47,
        publicOrderId: "MGO26121201",
        customerName: "Ravi Kumar",
        mobileNumber: "9876543210",
        products: "Milk x 2, Ghee x 1",
        totalAmount: 1250,
      });

      assert.equal(inserts.length, 2);
      assert.equal(pushes.length, 2);
      assert.ok(
        inserts.every(
          ({ row }) =>
            row.title === "New Order Received" &&
            row.message.includes("Order ID: MGO26121201") &&
            row.message.includes("Products: Milk x 2, Ghee x 1") &&
            row.message.includes("Total Amount: Rs. 1250.00") &&
            !row.message.includes("47"),
        ),
      );
      assert.equal(pushes[0].data.publicOrderId, "MGO26121201");
      assert.equal(pushes[0].data.referenceId, "");
    },
  );
});

test("order confirmation sends a separate confirmed amount notification", async () => {
  await withNotificationStubs(
    { installationTokens: { 1: ["admin-device"], 2: ["super-device"] } },
    async ({ inserts, pushes }) => {
      await mobileAdminNotifications.notifyOrderConfirmed({
        internalOrderId: 47,
        publicOrderId: "MGO26121201",
        customerName: "Ravi Kumar",
        mobileNumber: "9876543210",
        confirmedAmount: 1190,
      });

      assert.equal(inserts.length, 2);
      assert.equal(pushes.length, 2);
      assert.ok(
        inserts.every(
          ({ row }) =>
            row.title === "Order Confirmed" &&
            row.message.includes("Order ID: MGO26121201") &&
            row.message.includes("Confirmed Amount: Rs. 1190.00"),
        ),
      );
    },
  );
});

test("recipient selection is limited to active ADMIN and SUPER_ADMIN role mappings", async () => {
  await withNotificationStubs(
    { recipients: administrators },
    async ({ recipientQueries }) => {
      await mobileAdminNotifications.notifyCustomerRegistered({
        userId: "MGU26121201",
        customerName: "Ravi Kumar",
        mobileNumber: "9876543210",
      });

      const query = recipientQueries[0];
      assert.deepEqual(query.values, [["ADMIN", "SUPER_ADMIN"]]);
      assert.match(query.sql, /ul\.is_active = 1/);
      assert.match(query.sql, /ul\.deleted_at IS NULL/);
      assert.match(
        query.sql,
        /UPPER\(TRIM\(ur\.role_name\)\) = ANY\(\$1::text\[\]\)/,
      );
    },
  );
});

test("customer, user, vendor, reseller, and inactive accounts are not selected", async () => {
  const unqualifiedAccounts = [
    { user_login_id: 3, user_id: "CUSTOMER1", role_name: "CUSTOMER" },
    { user_login_id: 4, user_id: "USER1", role_name: "USER" },
    { user_login_id: 5, user_id: "VENDOR1", role_name: "VENDOR" },
    { user_login_id: 6, user_id: "RESELLER1", role_name: "RESELLER" },
    { user_login_id: 7, user_id: "ADMIN2", role_name: "ADMIN", is_active: 0 },
  ];
  const returnedRecipients = unqualifiedAccounts.filter(
    (account) =>
      ["ADMIN", "SUPER_ADMIN"].includes(account.role_name) &&
      account.is_active !== 0,
  );

  await withNotificationStubs(
    { recipients: returnedRecipients },
    async ({ inserts, pushes }) => {
      await mobileAdminNotifications.notifyCustomerRegistered({
        userId: "MGU26121201",
        customerName: "Ravi Kumar",
        mobileNumber: "9876543210",
      });
      assert.equal(inserts.length, 0);
      assert.equal(pushes.length, 0);
    },
  );
});

test("missing FCM tokens do not prevent in-app notifications", async () => {
  await withNotificationStubs(
    { recipients: [administrators[0]] },
    async ({ inserts, pushes }) => {
      await mobileAdminNotifications.notifyCustomerRegistered({
        userId: "MGU26121201",
        customerName: "Ravi Kumar",
        mobileNumber: "9876543210",
      });
      assert.equal(inserts.length, 1);
      assert.equal(pushes.length, 0);
    },
  );
});

test("multiple installation tokens are pushed once each without duplicating in-app rows", async () => {
  await withNotificationStubs(
    {
      recipients: [
        { ...administrators[0], fcm_token: "shared-device" },
      ],
      installationTokens: {
        1: ["shared-device", "second-device", "third-device"],
      },
    },
    async ({ inserts, pushes }) => {
      await mobileAdminNotifications.notifyCustomerRegistered({
        userId: "MGU26121201",
        customerName: "Ravi Kumar",
        mobileNumber: "9876543210",
      });

      assert.equal(inserts.length, 1);
      assert.deepEqual(
        pushes.map((push) => push.fcmToken),
        ["shared-device", "second-device", "third-device"],
      );
    },
  );
});

test("a failed push does not block delivery to another administrator", async () => {
  await withNotificationStubs(
    {
      installationTokens: { 1: ["bad-device"], 2: ["good-device"] },
      failedTokens: ["bad-device"],
    },
    async ({ inserts, pushes }) => {
      await mobileAdminNotifications.notifyOrderPlaced({
        internalOrderId: 47,
        publicOrderId: "MGO26121201",
        customerName: "Ravi Kumar",
        mobileNumber: "9876543210",
        products: "Milk x 2",
        totalAmount: 500,
      });
      assert.equal(inserts.length, 2);
      assert.deepEqual(
        pushes.map((push) => push.fcmToken),
        ["bad-device", "good-device"],
      );
    },
  );
});

test("a failed in-app insert for one recipient does not block others", async () => {
  await withNotificationStubs(
    {
      installationTokens: { 1: ["admin-device"], 2: ["super-device"] },
      failedUserIds: ["MGA260801"],
    },
    async ({ inserts, pushes }) => {
      const result = await mobileAdminNotifications.notifyCustomerRegistered({
        userId: "MGU26121201",
        customerName: "Ravi Kumar",
        mobileNumber: "9876543210",
      });
      assert.deepEqual(inserts.map(({ row }) => row.user_id), ["MGSA260801"]);
      assert.deepEqual(pushes.map((push) => push.data.userId), ["MGSA260801"]);
      assert.deepEqual(result.failedAdmins, ["MGA260801"]);
    },
  );
});

test("repeated order confirmation calls create one in-app row and one push per recipient", async () => {
  await withNotificationStubs(
    { installationTokens: { 1: ["admin-device"], 2: ["super-device"] } },
    async ({ inserts, pushes }) => {
      const confirmation = {
        internalOrderId: 47,
        publicOrderId: "MGO26121201",
        customerName: "Ravi Kumar",
        mobileNumber: "9876543210",
        confirmedAmount: 1190,
      };
      await mobileAdminNotifications.notifyOrderConfirmed(confirmation);
      await mobileAdminNotifications.notifyOrderConfirmed(confirmation);

      assert.equal(inserts.length, 2);
      assert.equal(pushes.length, 2);
      assert.ok(
        inserts.every(
          ({ values }) => values[5] === "ORDER_CONFIRMED:47",
        ),
      );
    },
  );
});

test("order placement and confirmation use distinct deduplication events", async () => {
  await withNotificationStubs(
    { recipients: [administrators[0]] },
    async ({ inserts }) => {
      await mobileAdminNotifications.notifyOrderPlaced({
        internalOrderId: 47,
        publicOrderId: "MGO26121201",
        customerName: "Ravi Kumar",
        mobileNumber: "9876543210",
        products: "Milk x 2",
        totalAmount: 500,
      });
      await mobileAdminNotifications.notifyOrderConfirmed({
        internalOrderId: 47,
        publicOrderId: "MGO26121201",
        customerName: "Ravi Kumar",
        mobileNumber: "9876543210",
        confirmedAmount: 500,
      });

      assert.deepEqual(
        inserts.map(({ values }) => values[5]),
        ["ORDER_PLACED:47", "ORDER_CONFIRMED:47"],
      );
    },
  );
});

test("mobile event creation bypasses legacy Web Admin and customer notification paths", async () => {
  await withNotificationStubs(
    { recipients: [administrators[0]] },
    async ({ recipientQueries }) => {
      const originalNotifySuperAdmins = Notification.notifySuperAdmins;
      let legacyAdminNotifierCalled = false;
      Notification.notifySuperAdmins = async () => {
        legacyAdminNotifierCalled = true;
      };

      try {
        await mobileAdminNotifications.notifyCustomerRegistered({
          userId: "MGU26121201",
          customerName: "Ravi Kumar",
          mobileNumber: "9876543210",
        });
      } finally {
        Notification.notifySuperAdmins = originalNotifySuperAdmins;
      }

      assert.equal(legacyAdminNotifierCalled, false);
      assert.equal(recipientQueries.length, 1);
    },
  );
});
