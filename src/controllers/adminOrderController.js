const { logException } = require("../utils/exceptionLogger.js");
const pool = require("../../db");
const AdminOrder = require("../models/AdminOrder");
// const xpressbeesService = require("../services/xpressbeesService");
const shiprocketService = require("../services/shiprocketService");
const isShiprocketEnabled =
  String(process.env.SHIPROCKET_ENABLED).toLowerCase() === "true";
// Limit concurrent Shiprocket acceptance operations
// to protect the existing PostgreSQL connection pool.
let shiprocketAcceptanceInProgress = false;
const logShiprocketAcceptance = async ({
  orderId,
  operation = "ORDER_ACCEPTANCE",
  awb = null,
  stage,
  success = false,
  message = null,
  details = null,
}) => {
  await shiprocketService.saveShiprocketLog({
    order_id: orderId ? String(orderId) : null,
    operation,
    awb_code: awb ? String(awb) : null,
    response_payload: {
      stage,
      ...(details || {}),
    },
    is_success: success,
    error_message: message,
  });
};
// const Warehouse = require("../models/Warehouse");
const { sendSMS } = require("../services/smsService");
const Notification = require("../models/Notification");
const createAdminOrder = async (req, res) => {
  try {
    const { user_id, productId, quantity, warehouse_id } = req.body || {};

    if (!user_id) {
      return res.status(400).json({
        success: false,
        message: "user_id is required",
      });
    }

    if (!productId) {
      return res.status(400).json({
        success: false,
        message: "productId is required",
      });
    }

    const order = await AdminOrder.createAdminOrder({
      user_id,
      productId,
      quantity: quantity || 1,
      warehouse_id: warehouse_id || null,
      changed_by: req.authenticatedUser?.id ?? null,
    });

    return res.status(201).json({
      success: true,
      message: "Admin order created successfully",
      data: order,
    });
  } catch (error) {
    void logException(error);
    console.error("CREATE ADMIN ORDER ERROR:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* --------------------------------
   GET ALL ADMIN ORDERS
-------------------------------- */

// const getAdminOrders = async (req, res) => {
//   try {
//     const orders = await AdminOrder.getAdminOrders();

//     return res.status(200).json({
//       success: true,
//       count: orders.length,
//       data: orders,
//     });
//   } catch (error) {
//     void logException(error);
//     console.error("GET ADMIN ORDERS ERROR:", error);

//     return res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// };
const getAdminOrders = async (req, res) => {
  try {
    const loggedInUserId = String(req.authenticatedUser?.id || "").trim();

    if (!loggedInUserId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const orders = await AdminOrder.getAdminOrders(loggedInUserId);

    return res.status(200).json({
      success: true,
      count: orders.length,
      data: orders,
    });
  } catch (error) {
    void logException(error);
    console.error("GET ADMIN ORDERS ERROR:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
/* --------------------------------
   GET ADMIN ORDER BY ID
-------------------------------- */

const getAdminOrderById = async (req, res) => {
  try {
    const { id } = req.params;

    const order = await AdminOrder.getAdminOrderById(id);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: order,
    });
  } catch (error) {
    void logException(error);
    console.error("GET ADMIN ORDER ERROR:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* --------------------------------
   UPDATE ADMIN ORDER
-------------------------------- */

const updateAdminOrder = async (req, res) => {
  console.log("ADMIN UPDATE CONTROLLER HIT", req.params.id, req.body);
  try {
    const { id } = req.params;

    const {
      status,
      payment_status,
      warehouse_id,
      tracking_number,
      courier_name,
    } = req.body || {};

    const order = await AdminOrder.updateAdminOrder(id, {
      status,
      payment_status,
      warehouse_id,
      tracking_number,
      courier_name,
      changed_by: req.authenticatedUser?.id ?? null,
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Order updated successfully",
      data: order,
    });
  } catch (error) {
    void logException(error);
    console.error("UPDATE ADMIN ORDER ERROR:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* --------------------------------
   DELETE ADMIN ORDER
-------------------------------- */

const deleteAdminOrder = async (req, res) => {
  try {
    const { id } = req.params;

    const order = await AdminOrder.deleteAdminOrder(id);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Order deleted successfully",
      data: order,
    });
  } catch (error) {
    void logException(error);
    console.error("DELETE ADMIN ORDER ERROR:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* --------------------------------
   DELETE ALL ADMIN ORDERS
-------------------------------- */

const deleteAllAdminOrders = async (req, res) => {
  try {
    const deletedOrders = await AdminOrder.deleteAllAdminOrders();

    return res.status(200).json({
      success: true,
      message: "All admin orders deleted successfully",
      count: deletedOrders.length,
      data: deletedOrders,
    });
  } catch (error) {
    void logException(error);
    console.error("DELETE ALL ADMIN ORDERS ERROR:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

async function findActiveHubForPincode(pincode) {
  const normalizedPincode = String(pincode ?? "").trim();

  if (!/^\d{6}$/.test(normalizedPincode)) {
    throw new Error("Customer pincode must contain 6 digits.");
  }

  const numericPincode = Number(normalizedPincode);

  // First priority: match the hub's primary pincode.
  let result = await pool.query(
    `
      SELECT
        h.hubid AS id,
        h.hubpincode AS pincode
      FROM hubs h
      WHERE h.hubpincode = $1
        AND h.is_active = 1
      LIMIT 1
    `,
    [numericPincode],
  );

  if (result.rows.length > 0) {
    return result.rows[0];
  }

  // Second priority: match an active hub route.
  result = await pool.query(
    `
      SELECT
        h.hubid AS id,
        h.hubpincode AS pincode
      FROM hubroute hr
      INNER JOIN hubs h
        ON h.hubid = hr.hubid
      WHERE hr.hubroutepincode = $1
        AND hr.is_active = 1
        AND h.is_active = 1
      LIMIT 1
    `,
    [numericPincode],
  );

  if (result.rows.length > 0) {
    return result.rows[0];
  }

  return {
    id: "HUB001",
    pincode: "500018",
  };
}

/* --------------------------------
   VERIFY / ACCEPT ADMIN ORDER
-------------------------------- */
const verifyAdminOrder = async (req, res) => {
  let lockClient = null;
  let lockAcquired = false;
  let lockOrderId = null;
  let acceptanceSlotAcquired = false;
  let requiresShiprocket = false;
  let acceptanceStage = "INITIAL_VALIDATION";
  let acceptanceAwb = null;
  try {
    // const verifyAdminOrder = async (req, res) => {
    //   try {
    const { id } = req.params;

    // const { status } = req.body || {};

    const requestedMethod = String(req.body?.delivery_method || "")
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, "_");

    let delivery_method;

    if (["MANAGANUGA", "MANA_GANUGA"].includes(requestedMethod)) {
      delivery_method = "MANAGANUGA";
    } else if (
      ["SELF", "VENDOR", "VENDOR_DELIVERY"].includes(requestedMethod)
    ) {
      delivery_method = "SELF";
    } else {
      return res.status(400).json({
        success: false,
        message: "Invalid delivery method. Select MANAGANUGA or SELF.",
      });
    }

    // Get authenticated user from the existing authentication middleware.
    const loggedInUserId = String(req.authenticatedUser?.id || "").trim();

    if (!loggedInUserId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    // Get actual role and assigned hub from the database.
    const actorResult = await pool.query(
      `
  SELECT
    ul.user_id,
    ul.role,
    ui.hubid
  FROM public.user_login ul
  LEFT JOIN public.user_info ui
    ON ui.user_id = ul.user_id
  WHERE ul.user_id = $1::varchar
    AND ul.is_active = 1
  `,
      [loggedInUserId],
    );

    const actor = actorResult.rows[0];
    const actorRole = Number(actor?.role);

    if (!actor || ![1, 2, 3].includes(actorRole)) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to accept orders.",
      });
    }

    // Vendors can only use SELF delivery.
    if (actorRole === 3 && delivery_method !== "SELF") {
      return res.status(403).json({
        success: false,
        message: "Vendors can only accept orders using SELF delivery.",
      });
    }

    // Super Admin and Admin can only use MANAGANUGA delivery.
    if ([1, 2].includes(actorRole) && delivery_method !== "MANAGANUGA") {
      return res.status(403).json({
        success: false,
        message:
          "Super Admin and Admin can only accept orders using MANAGANUGA delivery.",
      });
    }

    // Never accept a MANAGANUGA order without Shiprocket.
    if (delivery_method === "MANAGANUGA" && !isShiprocketEnabled) {
      return res.status(503).json({
        success: false,
        message: "Shiprocket integration is temporarily disabled.",
      });
    }

    requiresShiprocket = delivery_method === "MANAGANUGA";

    console.log("========== VERIFY ADMIN ORDER API HIT ==========");
    console.log("ORDER ID:", id);
    console.log("DELIVERY METHOD:", delivery_method);
    console.log("ACCEPTED BY:", loggedInUserId);

    const logAcceptanceFailure = async (stage, message, details = null) => {
      if (!requiresShiprocket) return;

      await logShiprocketAcceptance({
        orderId: id,
        stage,
        success: false,
        message,
        details,
      });
    };

    {
      lockOrderId = Number(id);
      acceptanceStage = "ACCEPTANCE_LOCK";

      if (
        !Number.isInteger(lockOrderId) ||
        lockOrderId <= 0 ||
        lockOrderId > 2147483647
      ) {
        await logAcceptanceFailure("ACCEPTANCE_LOCK", "Invalid order ID");
        return res.status(400).json({
          success: false,
          message: "Valid order ID is required.",
        });
      }
      if (shiprocketAcceptanceInProgress) {
        await logAcceptanceFailure(
          "ACCEPTANCE_LOCK",
          "Another order acceptance is in progress",
        );

        return res.status(409).json({
          success: false,
          message:
            "Another order acceptance is in progress. Please try again shortly.",
        });
      }

      shiprocketAcceptanceInProgress = true;
      acceptanceSlotAcquired = true;
      lockClient = await pool.connect();

      let lockResult;

      try {
        lockResult = await lockClient.query(
          `
    SELECT pg_try_advisory_lock(
      $1::integer,
      $2::integer
    ) AS acquired
    `,
          [5001, lockOrderId],
        );
      } catch (lockError) {
        lockClient.release(lockError);
        lockClient = null;
        throw lockError;
      }

      lockAcquired = lockResult.rows[0]?.acquired === true;

      if (!lockAcquired) {
        await logAcceptanceFailure(
          "ACCEPTANCE_LOCK",
          "Order acceptance is already in progress",
        );

        return res.status(409).json({
          success: false,
          message: "Order acceptance is already in progress.",
        });
      }

      console.log("ORDER ACCEPTANCE LOCK ACQUIRED:", lockOrderId);
    }
    acceptanceStage = "ORDER_LOOKUP";
    // --------------------------------
    // GET EXISTING ORDER
    // --------------------------------

    const existingOrder = await AdminOrder.getAdminOrderById(id);

    if (!existingOrder) {
      await logAcceptanceFailure("ORDER_LOOKUP", "Order not found");
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }
    // --------------------------------
    // VALIDATE ORDER ACCESS
    // --------------------------------

    acceptanceStage = "ORDER_ACCESS_VALIDATION";

    const existingMethod = String(existingOrder.delivery_method || "")
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, "_");

    const orderHub = String(existingOrder.hubcode || "")
      .trim()
      .toUpperCase();

    const actorHub = String(actor.hubid || "")
      .trim()
      .toUpperCase();

    const isExistingShiprocketOrder = ["MANAGANUGA", "MANA_GANUGA"].includes(
      existingMethod,
    );

    const isExistingVendorOrder = [
      "SELF",
      "VENDOR",
      "VENDOR_DELIVERY",
    ].includes(existingMethod);

    // --------------------------------------------
    // VENDOR ORDER ACCESS
    // --------------------------------------------

    if (actorRole === 3) {
      if (
        !actorHub ||
        actorHub === "HUB001" ||
        orderHub === "HUB001" ||
        actorHub !== orderHub ||
        isExistingShiprocketOrder
      ) {
        return res.status(403).json({
          success: false,
          message: "This order is not assigned to your vendor hub.",
        });
      }
    }

    // --------------------------------------------
    // SUPER ADMIN / ADMIN ORDER ACCESS
    // --------------------------------------------

    if ([1, 2].includes(actorRole)) {
      // Never convert an existing vendor order
      // into a Shiprocket order.
      if (isExistingVendorOrder) {
        return res.status(403).json({
          success: false,
          message: "This order belongs to vendor delivery.",
        });
      }

      // HUB001 is exclusively reserved for ManaGanuga.
      // Check vendor assignment only for other hubs.
      if (orderHub !== "HUB001" && !isExistingShiprocketOrder) {
        const vendorResult = await pool.query(
          `
      SELECT 1
      FROM public.user_info ui
      INNER JOIN public.user_login ul
        ON ul.user_id = ui.user_id
      WHERE ul.role = 3
        AND ul.is_active = 1
        AND UPPER(TRIM(ui.hubid)) = $1
      LIMIT 1
      `,
          [orderHub || null],
        );

        if (vendorResult.rowCount > 0) {
          return res.status(403).json({
            success: false,
            message: "This order is assigned to an active vendor.",
          });
        }
      }
    }
    // Accept only pending orders.
    // const existingStatus = String(existingOrder.status || "")
    //   .trim()
    //   .toUpperCase();
    const existingStatus = String(existingOrder.current_status ?? "")
      .trim()
      .toUpperCase();

    console.log("ORDER ACCEPTANCE VALIDATION:", {
      id: existingOrder.id,
      order_id: existingOrder.order_id,
      current_status: existingStatus,
      admin_verified: existingOrder.admin_verified,
      admin_accepted: existingOrder.admin_accepted,
      tracking_number: existingOrder.tracking_number,
    });

    if (
      !["PLACED", "PENDING"].includes(existingStatus) ||
      existingOrder.admin_verified === true ||
      existingOrder.admin_accepted === true ||
      existingOrder.tracking_number
    ) {
      return res.status(409).json({
        success: false,
        message: "This order is not eligible for acceptance.",
      });
    }

    // Prevent SELF acceptance when a Shiprocket creation
    // or AWB attempt has already been recorded.
    if (delivery_method === "SELF") {
      const shipmentAttempt = await pool.query(
        `
    SELECT 1
    FROM public.shiprocket_log
    WHERE order_id = $1
      AND operation IN (
        'CREATE_SHIPMENT_ATTEMPT',
        'CREATE_SHIPMENT',
        'CREATE_SHIPMENT_RESULT',
        'AWB_ASSIGNMENT_ATTEMPT',
        'AWB_ASSIGNMENT',
        'AWB_ASSIGNMENT_RESULT'
      )
    LIMIT 1
    `,
        [String(existingOrder.id)],
      );

      if (shipmentAttempt.rowCount > 0) {
        return res.status(409).json({
          success: false,
          message:
            "A Shiprocket shipment attempt already exists. Reconciliation is required before SELF acceptance.",
        });
      }
    }
    // --------------------------------
    // GET CONFIRMED ORDER PACKAGING
    // --------------------------------

    let savedPackage = null;
    let outerBox = null; //added
    acceptanceStage = "PACKAGING_VALIDATION";
    if (String(delivery_method).toUpperCase() === "MANAGANUGA") {
      const packageResult = await pool.query(
        `
      SELECT
        pckg_id,
        pckg_name,
        pckg_type,
        dead_wt,
        vol_wt,
        chargeable_wt,
        length,
        breadth,
        height,
        pck_weight,
        max_weight,
        capacity_value,
        capacity_unit,
        gross_pckg_wt,
        packing_status
      FROM public.order_packages
      WHERE order_id = $1
        AND packing_status IN ('CONFIRMED', 'PACKED')
      LIMIT 1
    `,
        [String(existingOrder.order_id)],
      );

      if (packageResult.rows.length === 0) {
        await logAcceptanceFailure(
          "PACKAGING_VALIDATION",
          "Confirmed packaging details not found",
        );

        return res.status(400).json({
          success: false,
          message:
            "Confirmed packaging details not found. Please confirm the order packages before accepting the order.",
        });
      }

      savedPackage = packageResult.rows[0];
      if (
        !Array.isArray(savedPackage.length) ||
        !Array.isArray(savedPackage.breadth) ||
        !Array.isArray(savedPackage.height) ||
        savedPackage.length.length === 0 ||
        savedPackage.length.length !== savedPackage.breadth.length ||
        savedPackage.length.length !== savedPackage.height.length ||
        !savedPackage.length.every(
          (v) => Number.isFinite(Number(v)) && Number(v) > 0,
        ) ||
        !savedPackage.breadth.every(
          (v) => Number.isFinite(Number(v)) && Number(v) > 0,
        ) ||
        !savedPackage.height.every(
          (v) => Number.isFinite(Number(v)) && Number(v) > 0,
        )
      ) {
        await logAcceptanceFailure(
          "PACKAGING_VALIDATION",
          "Invalid package dimensions",
        );
        return res.status(400).json({
          success: false,
          message:
            "Invalid package dimensions. Please check the saved packaging details.",
        });
      }

      // Calculate the dimensions of one common outer shipping box.
      outerBox = AdminOrder.calculateOuterBoxDimensions(
        savedPackage.length.map((length, index) => ({
          length,
          breadth: savedPackage.breadth[index],
          height: savedPackage.height[index],
        })),
      );

      console.log("CALCULATED COMMON OUTER BOX:", outerBox);
      if (
        !outerBox ||
        !Number.isFinite(Number(outerBox.length)) ||
        !Number.isFinite(Number(outerBox.breadth)) ||
        !Number.isFinite(Number(outerBox.height)) ||
        Number(outerBox.length) <= 0 ||
        Number(outerBox.breadth) <= 0 ||
        Number(outerBox.height) <= 0
      ) {
        await logAcceptanceFailure(
          "PACKAGING_VALIDATION",
          "Unable to calculate valid outer shipping box dimensions",
        );
        return res.status(400).json({
          success: false,
          message: "Unable to calculate valid outer shipping box dimensions.",
        });
      }
      if (
        !Number.isFinite(Number(savedPackage.dead_wt)) ||
        Number(savedPackage.dead_wt) <= 0
      ) {
        await logAcceptanceFailure(
          "PACKAGING_VALIDATION",
          "Invalid package dead weight",
        );
        return res.status(400).json({
          success: false,
          message:
            "Invalid package dead weight. Please check the saved packaging.",
        });
      }

      console.log("CONFIRMED ORDER PACKAGING:", {
        order_id: existingOrder.order_id,
        pckg_id: savedPackage.pckg_id,
        dead_wt: savedPackage.dead_wt,
        vol_wt: savedPackage.vol_wt,
        chargeable_wt: savedPackage.chargeable_wt,
        length: savedPackage.length,
        breadth: savedPackage.breadth,
        height: savedPackage.height,
      });
    }
    // Prevent duplicate shipment creation.
    if (
      String(delivery_method).toUpperCase() === "MANAGANUGA" &&
      existingOrder.tracking_number
    ) {
      await logAcceptanceFailure(
        "DUPLICATE_SHIPMENT_CHECK",
        "Shipment already exists for this order",
        {
          existing_awb: String(existingOrder.tracking_number),
        },
      );
      return res.status(409).json({
        success: false,
        message: "Shipment already exists for this order.",
        tracking_number: existingOrder.tracking_number,
      });
    }

    // Prevent re-verification of an already accepted order.
    if (
      existingOrder.admin_verified === true ||
      existingOrder.admin_accepted === true
    ) {
      await logAcceptanceFailure(
        "DUPLICATE_ACCEPTANCE_CHECK",
        "This order has already been accepted",
        {
          admin_verified: existingOrder.admin_verified,
          admin_accepted: existingOrder.admin_accepted,
        },
      );
      return res.status(409).json({
        success: false,
        message: "This order has already been accepted.",
      });
    }
    // console.log("ADMIN ORDER BEFORE VERIFY:", existingOrder);
    console.log("ADMIN ORDER BEFORE VERIFY:", {
      id: existingOrder.id,
      order_id: existingOrder.order_id,
      status: existingOrder.status,
      delivery_method: existingOrder.delivery_method || null,
    });

    // --------------------------------
    // VERIFY / ACCEPT ORDER
    // --------------------------------

    // const order = await AdminOrder.verifyAdminOrder(id, {
    //   status: status || "PROCESSING",
    //   delivery_method,
    // });

    // if (!order) {
    //   return res.status(404).json({
    //     success: false,
    //     message: "Order not found",
    //   });
    // }
    // const requiresShiprocket =
    //   String(delivery_method).toUpperCase() === "MANAGANUGA" &&
    //   isShiprocketEnabled;

    // let order = existingOrder;

    // // SELF delivery only.
    // // No packaging or Shiprocket shipment creation.
    // if (delivery_method === "SELF") {
    //   order = await AdminOrder.verifyAdminOrder(id, {
    //     status: "PROCESSING",
    //     delivery_method: "SELF",
    //   });
    //   const order = await AdminOrder.verifyAdminOrder(id, {
    //     status: status || "PROCESSING",
    //     delivery_method,
    //     changed_by: req.authenticatedUser?.id ?? null,
    //   });

    //   if (!order) {
    //     return res.status(409).json({
    //       success: false,
    //       message: "Order could not be accepted.",
    //     });
    //   }
    // }
    let order = existingOrder;

    // SELF delivery only.
    // No packaging or Shiprocket shipment creation.
    if (delivery_method === "SELF") {
      order = await AdminOrder.verifyAdminOrder(id, {
        status: "ACCEPTED",
        delivery_method: "SELF",
        changed_by: loggedInUserId,
      });

      if (!order) {
        return res.status(409).json({
          success: false,
          message: "Order could not be accepted.",
        });
      }
    }
    // --------------------------------
    // CREATE ORDER ACCEPTANCE NOTIFICATION FOR ADMIN
    // --------------------------------

    const sendAcceptanceNotification = async () => {
      try {
        const acceptedByUserId = loggedInUserId;

        if (!acceptedByUserId) {
          console.warn(
            `Admin acceptance notification skipped: acceptedByUserId missing for order ${order.id}`,
          );
        } else {
          // Resolve the customer ID for the notification message.
          const customerResult = await pool.query(
            `
        SELECT user_id
        FROM public.orders
        WHERE id = $1::integer
        LIMIT 1
        `,
            [Number(order.id)],
          );

          const customerUserId = customerResult.rows[0]?.user_id;

          await Notification.createNotification({
            userId: acceptedByUserId,
            title: "Order Accepted Successfully",
            message: `Order ${order.order_id || order.id} for customer ${customerUserId || "Unknown"} has been verified and accepted.`,
            type: "ORDER_ACCEPTED",
            referenceId: Number(order.id) || null,
          });

          console.log(
            `ORDER ACCEPTANCE NOTIFICATION CREATED: Order ${order.id}, Admin ${acceptedByUserId}`,
          );
        }
      } catch (notificationError) {
        void logException(notificationError);
        console.error(
          `ORDER ACCEPTANCE NOTIFICATION FAILED FOR ORDER ${order.id}:`,
          notificationError.message,
        );
      }
    };

    // if (!requiresShiprocket) {
    //   await sendAcceptanceNotification();
    // }
    // --------------------------------
    // COMMON ORDER CONFIRMATION SMS
    // --------------------------------

    const sendOrderConfirmationSMS = async () => {
      try {
        const customerPhone = String(existingOrder.customer_phone || "").trim();

        const templateId = process.env.SMS_ORDER_CONFIRMED_TEMPLATE_ID;

        if (!customerPhone) {
          console.warn(
            `ORDER CONFIRMATION SMS SKIPPED: No mobile number for order ${order.id}`,
          );
          return;
        }

        if (!templateId) {
          console.error(
            "ORDER CONFIRMATION SMS FAILED: Template ID is missing",
          );
          return;
        }

        const confirmationMessage = `ManaGanuga: Order ${order.id} confirmed successfully. Thank you for shopping with us.`;

        const smsResponse = await sendSMS(
          customerPhone,
          confirmationMessage,
          templateId,
        );

        const responseText =
          typeof smsResponse === "string"
            ? smsResponse
            : JSON.stringify(smsResponse ?? null);

        const campaignId =
          smsResponse?.campid ||
          responseText.match(/["']?campid["']?\s*:\s*["']([^"']+)["']/i)?.[1];

        if (campaignId) {
          console.log(
            `ORDER CONFIRMATION SMS ACCEPTED BY PROVIDER: Order ${order.id}, Delivery Method: ${delivery_method}`,
          );
        } else {
          console.error(
            `ORDER CONFIRMATION SMS FAILED OR UNCONFIRMED: Order ${order.id}, Delivery Method: ${delivery_method}`,
          );
        }
      } catch (smsError) {
        void logException(smsError);

        console.error(
          `ORDER CONFIRMATION SMS FAILED FOR ORDER ${order.id}:`,
          smsError.message,
        );
      }
    };

    // SELF delivery acceptance
    if (!requiresShiprocket) {
      await sendAcceptanceNotification();
      await sendOrderConfirmationSMS();
    }
    // --------------------------------
    // MANAGANUGA DELIVERY
    // --------------------------------

    if (String(delivery_method).toUpperCase() === "MANAGANUGA") {
      // --------------------------------
      // TEMPORARILY SKIP SHIPROCKET
      // --------------------------------

      // if (
      //   String(delivery_method).toUpperCase() === "MANAGANUGA" &&
      //   !isShiprocketEnabled
      // ) {
      //   console.log(
      //     `SHIPROCKET DISABLED: Skipping shipment creation for order ${order.id}`,
      //   );

      //   return res.status(200).json({
      //     success: true,
      //     message:
      //       "Order verified and accepted successfully. Shiprocket shipment creation is temporarily disabled.",
      //     data: order,
      //     shipment: null,
      //     shipment_skipped: true,
      //   });
      // }
      // console.log(`Creating Xpressbees shipment for order ${order.id}`);
      console.log(`Creating Shiprocket shipment for order ${order.id}`);
      acceptanceStage = "CUSTOMER_VALIDATION";
      if (!existingOrder.customer_name) {
        throw new Error("Customer name is missing");
      }

      if (!existingOrder.customer_phone) {
        throw new Error("Customer phone number is missing");
      }

      if (!existingOrder.address) {
        throw new Error("Customer address is missing");
      }

      if (!existingOrder.city) {
        throw new Error("Customer city is missing");
      }

      if (!existingOrder.state) {
        throw new Error("Customer state is missing");
      }

      if (!existingOrder.pincode) {
        throw new Error("Customer pincode is missing");
      }
      // --------------------------------
      // SHIPROCKET PICKUP LOCATION
      // Independent of vendor hub assignment
      // --------------------------------

      acceptanceStage = "PICKUP_LOCATION_SELECTION";

      const shiprocketHub = {
        id: "HUB001",
        pincode: "500018",
      };

      // Always use the registered ManaGanuga pickup warehouse.
      const pickupLocation = await shiprocketService.getPickupLocationByPincode(
        shiprocketHub.pincode,
      );

      await logShiprocketAcceptance({
        orderId: order.id,
        operation: "PICKUP_LOCATION_SELECTION",
        stage: "PICKUP_LOCATION_MATCHED",
        success: true,
        details: {
          hubcode: shiprocketHub.id,
          hub_pincode: shiprocketHub.pincode,
          pickup_location: pickupLocation,
        },
      });

      console.log("SHIPROCKET PICKUP LOCATION SELECTED:", {
        hubId: shiprocketHub.id,
        hubPincode: shiprocketHub.pincode,
        pickupLocation,
      });
      //     acceptanceStage = "HUB_ASSIGNMENT";
      //     const hub = await findActiveHubForPincode(existingOrder.pincode);

      //     const hubUpdateResult = await pool.query(
      //       `
      // UPDATE public.orders
      // SET hubcode = $1
      // WHERE id = $2
      // RETURNING hubcode
      // `,
      //       [hub.id, order.id],
      //     );

      //     if (hubUpdateResult.rowCount === 0) {
      //       throw new Error(`Could not save hubcode for order ${order.id}`);
      //     }

      //     console.log("ORDER HUBCODE SAVED:", {
      //       orderId: order.id,
      //       hubcode: hubUpdateResult.rows[0].hubcode,
      //     });
      //     await logShiprocketAcceptance({
      //       orderId: order.id,
      //       operation: "HUB_ASSIGNMENT",
      //       stage: "HUBCODE_SAVED",
      //       success: true,
      //       details: {
      //         hubcode: hubUpdateResult.rows[0].hubcode,
      //         hub_pincode: String(hub.pincode),
      //       },
      //     });
      //     // Find the registered Shiprocket pickup location using
      //     // const pickupLocation = await shiprocketService.getPickupLocationByPincode(
      //     //   hub.pincode,
      //     // );
      //     acceptanceStage = "PICKUP_LOCATION_SELECTION";

      //     const pickupLocation = await shiprocketService.getPickupLocationByPincode(
      //       hub.pincode,
      //     );

      //     await logShiprocketAcceptance({
      //       orderId: order.id,
      //       operation: "PICKUP_LOCATION_SELECTION",
      //       stage: "PICKUP_LOCATION_MATCHED",
      //       success: true,
      //       details: {
      //         hubcode: hub.id,
      //         hub_pincode: String(hub.pincode),
      //         pickup_location: pickupLocation,
      //       },
      //     });
      //     console.log("SELECTED HUB AND SHIPROCKET PICKUP LOCATION:", {
      //       hubId: hub.id,
      //       hubPincode: hub.pincode,
      //       pickupLocation,
      //     });

      // Shiprocket requires the exact registered pickup-location name.
      const warehouse = {
        name: pickupLocation,
      };
      acceptanceStage = "ORDER_ITEMS_VALIDATION";
      if (!existingOrder.items || existingOrder.items.length === 0) {
        throw new Error("Order items are missing");
      }

      const shipmentPayload = {
        order: {
          id: order.id,
          total_amount: Number(order.actual_amount ?? order.total_amount),
          delivery_charge: Number(order.delivery_charge || 0),
          payment_status: order.payment_status,
          email: existingOrder.customer_email || existingOrder.email || "",
        },

        address: {
          full_name: String(existingOrder.customer_name),
          address_line1: String(existingOrder.address),
          address_line2: "",
          city: String(existingOrder.city),
          state: String(existingOrder.state),
          postal_code: String(existingOrder.pincode),
          phone: String(existingOrder.customer_phone),
          email: existingOrder.customer_email || existingOrder.email || "",
        },

        warehouse: {
          name: String(warehouse.name),
        },

        items: existingOrder.items.map((item) => ({
          name: String(item.product_name),
          qty: Number(item.quantity),
          price: Number(item.unit_price),
          sku: String(item.product_id),
        })),

        // Read actual combined package weight from order_packages.
        // Dimensions will be mapped after confirming the physical parcel arrangement.
        packageDetails: {
          weight: Number(savedPackage.dead_wt),
          length: outerBox.length,
          breadth: outerBox.breadth,
          height: outerBox.height,
        },
      };

      // let shipment;

      // try {
      //   console.log("CALLING shiprocketService.createShipment()");
      let shipment;

      acceptanceStage = "SHIPMENT_CREATION";

      try {
        console.log("CALLING shiprocketService.createShipment()");
        shipment = await shiprocketService.createShipment(shipmentPayload);

        console.log("SHIPROCKET SHIPMENT RESPONSE SUMMARY:", {
          order_id: order.id,
          response_keys:
            shipment && typeof shipment === "object"
              ? Object.keys(shipment)
              : [],
          shipment_id:
            shipment?.shipment_id || shipment?.order?.shipment_id || null,
          awb_received: Boolean(
            shipment?.awb_code ||
            shipment?.awb?.response?.data?.awb_code ||
            shipment?.awb?.awb_code ||
            shipment?.order?.awb_code,
          ),
        });
      } catch (shipmentError) {
        void logException(shipmentError);
        const httpStatus = shipmentError.response?.status || null;

        console.error("========== SHIPMENT CREATION FAILED ==========");
        console.error("ORDER ID:", order.id);
        console.error("HTTP STATUS:", httpStatus);

        const safeError = new Error(
          `Shiprocket shipment creation failed${
            httpStatus ? ` (${httpStatus})` : ""
          }. Check shiprocket_log for sanitized API details.`,
        );

        safeError.httpStatus = httpStatus;

        throw safeError;
      }

      acceptanceStage = "AWB_VERIFICATION";
      const awbNumber =
        shipment?.awb_code ||
        shipment?.awb?.response?.data?.awb_code ||
        shipment?.awb?.awb_code ||
        shipment?.order?.awb_code;
      if (!awbNumber) {
        console.error("SHIPROCKET AWB MISSING:", {
          order_id: order.id,
          shipment_id:
            shipment?.shipment_id || shipment?.order?.shipment_id || null,
          response_keys:
            shipment && typeof shipment === "object"
              ? Object.keys(shipment)
              : [],
        });
        throw new Error(
          "Shiprocket order may have been created, but an AWB was not returned. Check Shiprocket before retrying.",
        );
      }
      acceptanceAwb = String(awbNumber);

      console.log(
        `SHIPROCKET AWB VERIFIED: Order ${order.id}, AWB ${awbNumber}`,
      );

      acceptanceStage = "LOCAL_ORDER_ACCEPTANCE";

      const updatedOrder = await AdminOrder.verifyAdminOrder(order.id, {
        status: "PROCESSING",
        delivery_method: "MANAGANUGA",
        tracking_number: String(awbNumber),
        courier_name: shipment?.courier_name || "Shiprocket",
        hubcode: orderHub || shiprocketHub.id,
      });

      if (!updatedOrder) {
        throw new Error(
          "Shiprocket AWB generated, but order acceptance could not be completed.",
        );
      }

      order = updatedOrder;
      // --------------------------------
      // SYNC ACTUAL SHIPROCKET STATUS
      // --------------------------------

      try {
        let actualStatus = null;
        let statusSource = null;

        const awb = String(awbNumber).trim();

        const shiprocketOrderId = shipment?.order?.order_id || null;

        // First priority: actual AWB tracking status.
        try {
          const trackingResponse = await shiprocketService.trackShipment(
            awb,
            order.id,
          );

          const extractedStatus = shiprocketService.extractShiprocketStatus(
            trackingResponse,
            awb,
          );

          if (extractedStatus?.status) {
            actualStatus = extractedStatus.status;
            statusSource = "AWB_TRACKING";
          }
        } catch (trackingError) {
          console.warn("INITIAL SHIPROCKET TRACKING UNAVAILABLE:", order.id);
        }

        // Second priority: Shiprocket dashboard order status.
        if (!actualStatus && shiprocketOrderId) {
          try {
            const remoteOrderStatus = await shiprocketService.getOrderStatus(
              shiprocketOrderId,
              order.id,
            );

            if (
              typeof remoteOrderStatus?.status === "string" &&
              remoteOrderStatus.status.trim()
            ) {
              actualStatus = remoteOrderStatus.status.trim();
              statusSource = "SHIPROCKET_ORDER";
            }
          } catch (statusError) {
            console.warn(
              "INITIAL SHIPROCKET ORDER STATUS UNAVAILABLE:",
              order.id,
            );
          }
        }

        if (actualStatus) {
          const previousStatus = order.status;

          const syncedOrder = await AdminOrder.updateShiprocketOrderStatus(
            order.id,
            awb,
            actualStatus,
            previousStatus,
          );

          if (syncedOrder) {
            order = {
              ...order,
              ...syncedOrder,
            };
          }

          await logShiprocketAcceptance({
            orderId: order.id,
            operation: "ORDER_STATUS_SYNC",
            awb,
            stage: "INITIAL_STATUS_SYNC",
            success: Boolean(syncedOrder),
            message: syncedOrder ? null : "Local status update was not applied",
            details: {
              previous_status: previousStatus,
              shiprocket_status: actualStatus,
              updated_status: syncedOrder?.status || null,
              status_source: statusSource,
              shiprocket_order_id: shiprocketOrderId,
            },
          });
        } else {
          await logShiprocketAcceptance({
            orderId: order.id,
            operation: "ORDER_STATUS_SYNC",
            awb,
            stage: "INITIAL_STATUS_SYNC",
            success: false,
            message: "Actual Shiprocket status is unavailable",
            details: {
              existing_status: order.status,
              shiprocket_order_id: shiprocketOrderId,
            },
          });
        }
      } catch (syncError) {
        console.error("INITIAL SHIPROCKET STATUS SYNC FAILED:", order.id);

        // Do not fail an already successful shipment acceptance.
        try {
          await logShiprocketAcceptance({
            orderId: order.id,
            operation: "ORDER_STATUS_SYNC",
            awb: awbNumber,
            stage: "INITIAL_STATUS_SYNC",
            success: false,
            message: "Initial status synchronization failed",
          });
        } catch (logError) {
          console.error("STATUS SYNC LOG FAILED");
        }
      }

      await logShiprocketAcceptance({
        orderId: order.id,
        operation: "ORDER_ACCEPTANCE",
        awb: awbNumber,
        stage: "LOCAL_ORDER_ACCEPTANCE",
        success: true,
        details: {
          admin_verified: order.admin_verified,
          admin_accepted: order.admin_accepted,
          order_status: order.status,
          tracking_number: String(awbNumber),
          shipment_id:
            shipment?.shipment_id || shipment?.order?.shipment_id || null,
        },
      });

      acceptanceStage = "ORDER_ACCEPTANCE_COMPLETED";

      // Send admin notification only after successful acceptance.
      await sendAcceptanceNotification();

      // Send order-confirmation SMS only after AWB verification.
      // try {
      //   const customerPhone = existingOrder.customer_phone;

      //   if (customerPhone) {
      //     const confirmationMessage =
      //       `ManaGanuga: Order ${order.id} confirmed successfully. ` +
      //       `AWB: ${awbNumber}. Thank you for shopping with us.`;

      //     await sendSMS(
      //       String(customerPhone),
      //       confirmationMessage,
      //       process.env.SMS_ORDER_CONFIRMED_TEMPLATE_ID,
      //     );

      //     console.log(
      //       `ORDER CONFIRMATION SMS SENT: Order ${order.id}, AWB ${awbNumber}`,
      //     );
      //   } else {
      //     console.warn(
      //       `ORDER CONFIRMATION SMS SKIPPED: No mobile number for order ${order.id}`,
      //     );
      //   }
      // } catch (smsError) {
      //   void logException(smsError);
      //   console.error(
      //     `ORDER CONFIRMATION SMS FAILED FOR ORDER ${order.id}:`,
      //     smsError.message,
      //   );
      // }
      // Send customer SMS after successful Shiprocket acceptance.
      await sendOrderConfirmationSMS();

      return res.status(200).json({
        success: true,
        message:
          "Order verified, accepted and Shiprocket shipment created successfully",
        data: order,
        shipment,
      });
    }

    // OTHER DELIVERY METHODS

    return res.status(200).json({
      success: true,
      message: "Order verified and accepted successfully",
      data: order,
    });
  } catch (error) {
    if (requiresShiprocket) {
      const safeFailureMessages = {
        INITIAL_VALIDATION: "Initial order acceptance validation failed",

        ACCEPTANCE_LOCK: "Unable to acquire order acceptance lock",

        ORDER_LOOKUP: "Unable to retrieve order details",

        PACKAGING_VALIDATION: "Unable to validate order packaging",

        CUSTOMER_VALIDATION: "Required customer delivery details are missing",

        HUB_ASSIGNMENT: "Unable to resolve or save order hub",

        PICKUP_LOCATION_SELECTION:
          "Unable to resolve Shiprocket pickup location",

        ORDER_ITEMS_VALIDATION: "Unable to validate order items",

        SHIPMENT_CREATION:
          "Shiprocket shipment creation failed. Check service operation logs",

        AWB_VERIFICATION: "Unable to verify Shiprocket AWB",

        LOCAL_ORDER_ACCEPTANCE:
          "Unable to complete local order acceptance after AWB generation",

        ORDER_ACCEPTANCE_COMPLETED:
          "An error occurred after local order acceptance",
      };

      await logShiprocketAcceptance({
        orderId: req.params.id,
        operation: "ORDER_ACCEPTANCE",
        awb: acceptanceAwb,
        stage: acceptanceStage,
        success: false,
        message:
          safeFailureMessages[acceptanceStage] ||
          "Shiprocket order acceptance failed",
        details: {
          awb_generated: Boolean(acceptanceAwb),
          http_status: error.httpStatus ?? error.response?.status ?? null,
        },
      });
    }

    void logException(error);
    console.error("VERIFY ADMIN ORDER ERROR:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  } finally {
    try {
      if (lockClient) {
        let releaseError = null;

        try {
          if (lockAcquired) {
            const unlockResult = await lockClient.query(
              `
            SELECT pg_advisory_unlock(
              $1::integer,
              $2::integer
            ) AS released
            `,
              [5001, lockOrderId],
            );

            if (unlockResult.rows[0]?.released !== true) {
              throw new Error("Order acceptance lock release failed.");
            }

            console.log("ORDER ACCEPTANCE LOCK RELEASED:", lockOrderId);
          }
        } catch (lockError) {
          releaseError = lockError;

          console.error(
            "ORDER ACCEPTANCE LOCK RELEASE ERROR:",
            lockError.message,
          );
        } finally {
          lockClient.release(releaseError || undefined);
        }
      }
    } finally {
      // Release only if this request acquired the slot.
      if (acceptanceSlotAcquired) {
        shiprocketAcceptanceInProgress = false;
      }
    }
  }
};

/* --------------------------------
   GET LIVE SHIPROCKET TRACKING
-------------------------------- */

const getShiprocketTracking = async (req, res) => {
  try {
    const { id } = req.params;

    // Find the order using its internal database ID.
    const order = await AdminOrder.getAdminOrderById(id);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const deliveryMethod = String(order.delivery_method || "")
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, "_");

    if (!["MANAGANUGA", "MANA_GANUGA"].includes(deliveryMethod)) {
      return res.status(400).json({
        success: false,
        message:
          "Shiprocket tracking is available only for ManaGanuga deliveries",
      });
    }

    const awb = String(order.tracking_number || "").trim();

    if (!awb) {
      return res.status(404).json({
        success: false,
        message: "No Shiprocket AWB is assigned to this order",
        data: {
          order_id: order.id,
          tracking_number: null,
          shiprocket_order_status: null,
          tracking_status: null,
        },
      });
    }

    // Retrieve the Shiprocket order ID saved during shipment creation.
    const shiprocketOrderResult = await pool.query(
      `
        SELECT response_payload->>'order_id' AS shiprocket_order_id
        FROM public.shiprocket_log
        WHERE order_id = $1
          AND operation = 'CREATE_SHIPMENT'
          AND is_success = TRUE
          AND response_payload->>'order_id' IS NOT NULL
        ORDER BY created_at DESC
        LIMIT 1
      `,
      [String(order.id)],
    );

    const shiprocketOrderId =
      shiprocketOrderResult.rows[0]?.shiprocket_order_id || null;

    // Fetch the exact Shiprocket dashboard order status.
    let shiprocketOrderStatus = null;

    if (shiprocketOrderId) {
      shiprocketOrderStatus = await shiprocketService.getOrderStatus(
        shiprocketOrderId,
        order.id,
      );
    }

    // Fetch courier/AWB tracking separately.
    const trackingResponse = await shiprocketService.trackShipment(
      awb,
      order.id,
    );

    const trackingData = trackingResponse?.tracking_data || {};

    const shipmentTrack = Array.isArray(trackingData.shipment_track)
      ? trackingData.shipment_track
      : [];

    const shipment = shipmentTrack[0] || {};

    const activities = Array.isArray(trackingData.shipment_track_activities)
      ? trackingData.shipment_track_activities
      : [];
    // --------------------------------
    // DETECT SHIPROCKET CANCELLATION
    // --------------------------------

    const shiprocketOrderStatusText = String(
      shiprocketOrderStatus?.status || "",
    )
      .trim()
      .toUpperCase();

    const trackingError = String(trackingData?.error || "")
      .trim()
      .toUpperCase();

    const isShiprocketCancelled =
      ["CANCELLED", "CANCELED"].includes(shiprocketOrderStatusText) ||
      trackingError.includes("AWB HAS BEEN CANCELLED") ||
      trackingError.includes("AWB HAS BEEN CANCELED") ||
      trackingError.includes("SHIPMENT HAS BEEN CANCELLED") ||
      trackingError.includes("SHIPMENT HAS BEEN CANCELED");

    const shiprocketTrackingStatus = String(
      shipment.current_status ||
        trackingData.shipment_status ||
        trackingData.track_status ||
        "",
    )
      .trim()
      .toUpperCase();

    const isShiprocketDelivered =
      !isShiprocketCancelled &&
      (["COMPLETED", "DELIVERED"].includes(shiprocketOrderStatusText) ||
        ["COMPLETED", "DELIVERED"].includes(shiprocketTrackingStatus));

    // Update the ManaGanuga database order status.
    let updatedOrderStatus = order.status;
    if (isShiprocketCancelled) {
      let updatedOrder;

      try {
        updatedOrder = await AdminOrder.updateShiprocketCancellation(order.id);
      } catch (error) {
        await logShiprocketAcceptance({
          orderId: order.id,
          operation: "CANCELLATION_SYNC",
          awb,
          stage: "DATABASE_STATUS_UPDATE",
          success: false,
          message: "Shiprocket cancellation database update failed",
          details: {
            previous_status: order.status,
            shiprocket_order_status: shiprocketOrderStatus?.status || null,
          },
        });

        throw error;
      }

      if (updatedOrder) {
        updatedOrderStatus = updatedOrder.status;

        console.log("SHIPROCKET CANCELLATION SYNCED TO DATABASE:", {
          orderId: updatedOrder.id,
          status: updatedOrder.status,
        });

        await logShiprocketAcceptance({
          orderId: order.id,
          operation: "CANCELLATION_SYNC",
          awb,
          stage: "DATABASE_STATUS_UPDATE",
          success: true,
          details: {
            previous_status: order.status,
            updated_status: updatedOrder.status,
            shiprocket_order_status: shiprocketOrderStatus?.status || null,
          },
        });
      } else {
        console.warn(
          "SHIPROCKET CANCELLATION DETECTED, BUT DATABASE STATUS WAS NOT UPDATED:",
          {
            orderId: order.id,
            existingStatus: order.status,
          },
        );

        await logShiprocketAcceptance({
          orderId: order.id,
          operation: "CANCELLATION_SYNC",
          awb,
          stage: "DATABASE_STATUS_UPDATE",
          success: false,
          message:
            "Cancellation detected but local order status was not updated",
          details: {
            existing_status: order.status,
          },
        });
      }
    } else if (isShiprocketDelivered) {
      const updatedOrder = await AdminOrder.updateShiprocketDelivered(order.id);

      if (updatedOrder) {
        updatedOrderStatus = updatedOrder.status;

        console.log("SHIPROCKET DELIVERY SYNCED TO DATABASE:", {
          orderId: updatedOrder.id,
          status: updatedOrder.status,
        });
      } else {
        console.warn(
          "SHIPROCKET DELIVERY DETECTED, BUT DATABASE STATUS WAS NOT UPDATED:",
          {
            orderId: order.id,
            existingStatus: order.status,
          },
        );
      }
    }

    return res.status(200).json({
      success: true,
      message: "Live Shiprocket order status and tracking fetched successfully",
      data: {
        order_id: order.id,
        order_number: order.order_id,
        user_id: order.user_id,

        // Exact order-level status from Shiprocket dashboard.
        shiprocket_order_id: shiprocketOrderId,
        shiprocket_order_status: shiprocketOrderStatus?.status || null,
        shiprocket_order_status_code:
          shiprocketOrderStatus?.status_code ?? null,

        // Courier tracking details remain separate.
        tracking_number: awb,
        courier_name: shipment.courier_name || order.courier_name || null,

        tracking_status: isShiprocketCancelled
          ? "Cancelled"
          : shipment.current_status ||
            trackingData.shipment_status ||
            trackingData.track_status ||
            "Tracking information unavailable",

        tracking_error: trackingData.error || null,

        cancellation_detected: isShiprocketCancelled,

        delivery_detected: isShiprocketDelivered,

        order_status: updatedOrderStatus,

        shipment_status: trackingData.shipment_status || null,
        track_status: trackingData.track_status || null,

        estimated_delivery_date: shipment.edd || trackingData.edd || null,
        delivered_date: shipment.delivered_date || null,

        activities,
        shipment_track: shipmentTrack,
      },
    });
  } catch (error) {
    void logException(error);
    console.error("GET SHIPROCKET TRACKING ERROR:", {
      orderId: req.params.id,
      httpStatus: error.response?.status || null,
      message: error.message,
    });

    return res.status(502).json({
      success: false,
      message:
        error.response?.data?.message ||
        "Unable to fetch live Shiprocket order status and tracking",
    });
  }
};

/* --------------------------------
   SAVE ORDER PACKAGING
-------------------------------- */

const saveOrderPackages = async (req, res) => {
  try {
    const { id } = req.params;
    const { packages } = req.body || {};

    const orderId = Number(id);

    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Valid order ID is required.",
      });
    }

    if (!Array.isArray(packages) || packages.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one package is required.",
      });
    }

    const result = await AdminOrder.saveOrderPackages(orderId, packages);

    return res.status(200).json({
      success: true,
      message: "Order packaging saved successfully.",
      data: result,
    });
  } catch (error) {
    void logException(error);

    console.error("SAVE ORDER PACKAGES ERROR:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to save order packaging.",
    });
  }
};

module.exports = {
  // createAdminOrder,
  getAdminOrders,
  getAdminOrderById,
  updateAdminOrder,
  getShiprocketTracking,
  // deleteAdminOrder,
  // deleteAllAdminOrders,
  verifyAdminOrder,
  saveOrderPackages,
};
