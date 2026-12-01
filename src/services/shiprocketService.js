const { logException } = require("../utils/exceptionLogger.js");
const axios = require("axios");
const pool = require("../../db");

const BASE_URL = "https://apiv2.shiprocket.in/v1/external";
//added
const isShiprocketEnabled =
  String(process.env.SHIPROCKET_ENABLED).toLowerCase() === "true";

const ensureShiprocketEnabled = () => {
  if (!isShiprocketEnabled) {
    throw new Error("Shiprocket integration is temporarily disabled.");
  }
};

// =====================================================
// SHIPROCKET LOG HELPER
// =====================================================

const saveShiprocketLog = async ({
  order_id = null,
  operation,
  awb_code = null,
  request_payload = null,
  response_payload = null,
  http_status = null,
  is_success = false,
  error_message = null,
  required = false,
}) => {
  try {
    await pool.query(
      `
        INSERT INTO public.shiprocket_log (
          order_id,
          operation,
          awb_code,
          request_payload,
          response_payload,
          http_status,
          is_success,
          error_message
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `,
      [
        order_id,
        operation,
        awb_code,
        request_payload == null ? null : JSON.stringify(request_payload),
        response_payload == null ? null : JSON.stringify(response_payload),
        http_status,
        is_success,
        error_message,
      ],
    );

    console.log(`SHIPROCKET LOG SAVED: ${operation}`);
  } catch (error) {
    void logException(error);

    console.error("SHIPROCKET DB LOG ERROR:", error.message);

    // Stop critical operations if their mandatory log cannot be saved.
    if (required) {
      throw new Error(`Unable to save mandatory Shiprocket log: ${operation}`);
    }
  }
};

// =====================================================
// AUTHENTICATION
// =====================================================

let token = null;
let tokenExpiry = null;
let loginPromise = null;

const login = async () => {
  // Stop all Shiprocket API requests when disabled.
  ensureShiprocketEnabled();
  // Reuse an existing valid token.
  if (token && tokenExpiry && Date.now() < tokenExpiry) {
    return token;
  }

  if (!loginPromise) {
    loginPromise = (async () => {
      let response = null;
      let logSaved = false;

      try {
        response = await axios.post(
          `${BASE_URL}/auth/login`,
          {
            email: process.env.SHIPROCKET_EMAIL,
            password: process.env.SHIPROCKET_PASSWORD,
          },
          {
            headers: {
              "Content-Type": "application/json",
            },
          },
        );

        if (!response.data?.token) {
          await saveShiprocketLog({
            operation: "LOGIN",
            request_payload: {
              credentials_masked: true,
            },
            response_payload: {
              token_received: false,
              response_keys:
                response.data && typeof response.data === "object"
                  ? Object.keys(response.data).filter((key) => key !== "token")
                  : [],
            },
            http_status: response.status,
            is_success: false,
            error_message: "Shiprocket login token missing",
          });

          logSaved = true;

          throw new Error("Shiprocket login failed: token missing");
        }

        token = response.data.token;
        tokenExpiry = Date.now() + 9 * 24 * 60 * 60 * 1000;

        await saveShiprocketLog({
          operation: "LOGIN",
          request_payload: {
            credentials_masked: true,
          },
          response_payload: {
            token_received: true,
            response_keys:
              response.data && typeof response.data === "object"
                ? Object.keys(response.data).filter((key) => key !== "token")
                : [],
          },
          http_status: response.status,
          is_success: true,
        });

        logSaved = true;

        console.log("SHIPROCKET LOGIN SUCCESS");

        return token;
      } catch (error) {
        void logException(error);
        if (!logSaved) {
          await saveShiprocketLog({
            operation: "LOGIN",
            request_payload: {
              credentials_masked: true,
            },
            response_payload: {
              response_received: Boolean(
                response?.data || error.response?.data,
              ),
              response_keys:
                (response?.data || error.response?.data) &&
                typeof (response?.data || error.response?.data) === "object"
                  ? Object.keys(response?.data || error.response?.data).filter(
                      (key) => key !== "token",
                    )
                  : [],
            },
            http_status: response?.status || error.response?.status || null,
            is_success: false,
            error_message: "Shiprocket login request failed",
          });
        }

        console.error("SHIPROCKET LOGIN FAILED:", error.message);

        throw error;
      }
    })().finally(() => {
      loginPromise = null;
    });
  }

  return loginPromise;
};

const getHeaders = async () => ({
  Authorization: `Bearer ${await login()}`,
  "Content-Type": "application/json",
});

// =====================================================
// PICKUP LOCATION
// =====================================================

// const getPickupLocationByPincode = async (pincode) => {
//   const normalizedPincode = String(pincode ?? "").trim();

//   if (!/^\d{6}$/.test(normalizedPincode)) {
//     throw new Error("Invalid pickup pincode.");
//   }

//   const headers = await getHeaders();
const getPickupLocationByPincode = async (pincode) => {
  const normalizedPincode = String(pincode ?? "").trim();

  if (!/^\d{6}$/.test(normalizedPincode)) {
    throw new Error("Invalid pickup pincode.");
  }

  // HUB001 is the only registered ManaGanuga pickup hub.
  if (normalizedPincode !== "500018") {
    await saveShiprocketLog({
      operation: "PICKUP_LOCATION_VALIDATION",
      request_payload: {
        pincode: normalizedPincode,
      },
      response_payload: {
        validation_passed: false,
        expected_pincode: "500018",
      },
      is_success: false,
      error_message: "Invalid ManaGanuga pickup pincode",
    });

    throw new Error(
      "Shiprocket pickup is permitted only from HUB001 (500018).",
    );
  }

  const headers = await getHeaders();

  let response;

  // Fetch registered Shiprocket pickup locations.
  try {
    response = await axios.get(`${BASE_URL}/settings/company/pickup`, {
      headers,
    });

    await saveShiprocketLog({
      operation: "PICKUP_LOCATION",
      request_payload: {
        pincode: normalizedPincode,
      },
      response_payload: {
        locations_received: Array.isArray(
          response.data?.data?.shipping_address,
        ),
        location_count: Array.isArray(response.data?.data?.shipping_address)
          ? response.data.data.shipping_address.length
          : 0,
      },
      http_status: response.status,
      is_success: true,
    });
  } catch (error) {
    void logException(error);
    await saveShiprocketLog({
      operation: "PICKUP_LOCATION",
      request_payload: {
        pincode: normalizedPincode,
      },
      response_payload: {
        response_received: Boolean(error.response?.data),
        response_keys:
          error.response?.data && typeof error.response.data === "object"
            ? Object.keys(error.response.data)
            : [],
      },
      http_status: error.response?.status || null,
      is_success: false,
      error_message: "Shiprocket pickup location request failed",
    });

    throw error;
  }

  // Match the registered pickup location.
  try {
    const locations = response.data?.data?.shipping_address;

    if (!Array.isArray(locations)) {
      throw new Error(
        "Unable to retrieve registered Shiprocket pickup locations.",
      );
    }

    const matches = locations.filter(
      (location) =>
        String(location.pin_code ?? "").trim() === normalizedPincode,
    );

    if (matches.length === 0) {
      throw new Error(
        `No registered Shiprocket pickup location found for pincode ${normalizedPincode}.`,
      );
    }

    if (matches.length > 1) {
      throw new Error(
        `Multiple Shiprocket pickup locations use pincode ${normalizedPincode}. Please resolve the ambiguity before creating the shipment.`,
      );
    }

    const pickupLocation = matches[0].pickup_location;

    if (!pickupLocation) {
      throw new Error(
        `Shiprocket pickup location name is missing for pincode ${normalizedPincode}.`,
      );
    }

    await saveShiprocketLog({
      operation: "PICKUP_LOCATION_MATCH",
      request_payload: {
        pincode: normalizedPincode,
      },
      response_payload: {
        match_found: true,
      },
      http_status: response.status,
      is_success: true,
    });

    return String(pickupLocation);
  } catch (error) {
    void logException(error);
    await saveShiprocketLog({
      operation: "PICKUP_LOCATION_MATCH",
      request_payload: {
        pincode: normalizedPincode,
      },
      response_payload: {
        match_found: false,
      },
      http_status: response.status,
      is_success: false,
      error_message: "No valid Shiprocket pickup location match found",
    });

    throw error;
  }
};
// =====================================================
// FIND EXISTING SHIPROCKET SHIPMENT
// =====================================================

const findExistingShipment = async (orderId) => {
  const result = await pool.query(
    `
    SELECT
      response_payload->>'order_id' AS shiprocket_order_id,
      response_payload->>'shipment_id' AS shipment_id,
      response_payload->>'awb_code' AS awb_code
    FROM public.shiprocket_log
    WHERE order_id = $1
      AND operation = 'CREATE_SHIPMENT'
      AND is_success = TRUE
      AND response_payload->>'shipment_id' IS NOT NULL
    ORDER BY created_at DESC
    LIMIT 1
    `,
    [String(orderId)],
  );

  return result.rows[0] || null;
};
// =====================================================
// CHECK PREVIOUS SHIPMENT CREATION ATTEMPTS
// =====================================================

const findPreviousShipmentAttempt = async (orderId) => {
  const result = await pool.query(
    `
    SELECT
      id,
      operation,
      is_success,
      http_status,
      response_payload,
      created_at
    FROM public.shiprocket_log
    WHERE order_id = $1
      AND operation IN (
        'CREATE_SHIPMENT',
        'CREATE_SHIPMENT_RESULT',
        'CREATE_SHIPMENT_ATTEMPT'
      )
    ORDER BY created_at DESC, id DESC
    LIMIT 1
    `,
    [String(orderId)],
  );

  return result.rows[0] || null;
};
// =====================================================
// CHECK PREVIOUS AWB ASSIGNMENT ATTEMPTS
// =====================================================

const findPreviousAwbAttempt = async (orderId, shipmentId) => {
  const result = await pool.query(
    `
    SELECT
      id,
      operation,
      awb_code,
      is_success,
      http_status,
      response_payload,
      created_at
    FROM public.shiprocket_log
    WHERE order_id = $1
      AND request_payload->>'shipment_id' = $2
      AND operation IN (
        'AWB_ASSIGNMENT_ATTEMPT',
        'AWB_ASSIGNMENT',
        'AWB_ASSIGNMENT_RESULT'
      )
    ORDER BY created_at DESC, id DESC
    LIMIT 1
    `,
    [String(orderId), String(shipmentId)],
  );

  return result.rows[0] || null;
};
// =====================================================
// CHECK EXISTING ORDER IN SHIPROCKET
// =====================================================

const findShiprocketOrder = async (orderId) => {
  const headers = await getHeaders();
  const normalizedOrderId = String(orderId).trim();

  try {
    const response = await axios.get(`${BASE_URL}/orders`, {
      headers,
      params: {
        filter_by: "channel_order_id",
        filter: normalizedOrderId,
      },
    });

    const orders = response.data?.data;

    if (!Array.isArray(orders)) {
      throw new Error("Invalid Shiprocket order lookup response");
    }
    const pagination = response.data?.meta?.pagination;

    if (
      !pagination ||
      Number(pagination.current_page) !== 1 ||
      Number(pagination.total_pages) !== 1 ||
      Number(pagination.total) !== orders.length ||
      Number(pagination.count) !== orders.length
    ) {
      throw new Error(
        "Shiprocket order lookup results are incomplete or ambiguous",
      );
    }
    const matches = orders.filter(
      (item) => String(item.channel_order_id).trim() === normalizedOrderId,
    );

    if (matches.length > 1) {
      throw new Error("Multiple matching Shiprocket orders found");
    }

    if (orders.length !== matches.length) {
      throw new Error("Unexpected Shiprocket order lookup results");
    }

    const existingOrder = matches[0] || null;

    await saveShiprocketLog({
      order_id: normalizedOrderId,
      operation: "EXISTING_SHIPMENT_CHECK",
      request_payload: {
        channel_order_id: normalizedOrderId,
      },
      response_payload: {
        order_found: Boolean(existingOrder),
        shiprocket_order_id: existingOrder?.id || null,
        status: existingOrder?.status || null,
      },
      http_status: response.status,
      is_success: true,
    });

    return existingOrder;
  } catch (error) {
    await saveShiprocketLog({
      order_id: normalizedOrderId,
      operation: "EXISTING_SHIPMENT_CHECK",
      http_status: error.response?.status || null,
      is_success: false,
      error_message: "Unable to verify existing Shiprocket order",
    });

    throw new Error(
      "Unable to verify existing Shiprocket order. Shipment creation stopped.",
    );
  }
};
// =====================================================
// CREATE SHIPMENT
// =====================================================

// const createShipment = async ({
//   order,
//   address,
//   warehouse,
//   items,
//   packageDetails,
// }) => {
//   const headers = await getHeaders();
const createShipment = async ({
  order,
  address,
  warehouse,
  items,
  packageDetails,
}) => {
  ensureShiprocketEnabled();

  // =====================================================
  // VALIDATE ORDER OWNERSHIP BEFORE SHIPROCKET REQUESTS
  // =====================================================

  const orderId = Number(order?.id);

  if (!Number.isInteger(orderId) || orderId <= 0 || orderId > 2147483647) {
    throw new Error("Invalid order ID for Shiprocket shipment.");
  }

  const orderResult = await pool.query(
    `
    SELECT
      o.id,
      o.hubcode,
      o.delivery_method,
      EXISTS (
        SELECT 1
        FROM public.user_info ui
        INNER JOIN public.user_login ul
          ON ul.user_id = ui.user_id
        WHERE ul.role = 3
          AND ul.is_active = 1
          AND UPPER(TRIM(ui.hubid)) =
              UPPER(TRIM(o.hubcode))
      ) AS has_active_vendor
    FROM public.orders o
    WHERE o.id = $1
    LIMIT 1
    `,
    [orderId],
  );

  const savedOrder = orderResult.rows[0];

  if (!savedOrder) {
    throw new Error("Order not found for Shiprocket shipment.");
  }

  const savedMethod = String(savedOrder.delivery_method || "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  const savedHub = String(savedOrder.hubcode || "")
    .trim()
    .toUpperCase();

  const isVendorDelivery = ["SELF", "VENDOR", "VENDOR_DELIVERY"].includes(
    savedMethod,
  );

  const isPlatformDelivery = ["MANAGANUGA", "MANA_GANUGA"].includes(
    savedMethod,
  );

  const isVendorAssigned =
    savedHub !== "" &&
    savedHub !== "HUB001" &&
    savedOrder.has_active_vendor === true &&
    !isPlatformDelivery;

  const hasUnknownMethod =
    savedMethod !== "" && !isVendorDelivery && !isPlatformDelivery;

  if (isVendorDelivery || isVendorAssigned || hasUnknownMethod) {
    await saveShiprocketLog({
      order_id: String(orderId),
      operation: "SHIPMENT_OWNERSHIP_VALIDATION",
      request_payload: {
        order_id: orderId,
        hubcode: savedHub || null,
        delivery_method: savedMethod || null,
      },
      response_payload: {
        validation_passed: false,
        reason: "ORDER_NOT_ELIGIBLE_FOR_SHIPROCKET",
      },
      is_success: false,
      error_message: "Order is not eligible for ManaGanuga Shiprocket delivery",
    });

    throw new Error(
      "This order is not eligible for Shiprocket shipment creation.",
    );
  }

  const headers = await getHeaders();
  // Record shipment validation failures.
  const logShipmentValidationFailure = async (message) => {
    await saveShiprocketLog({
      order_id: String(order.id),
      operation: "SHIPMENT_VALIDATION",
      response_payload: {
        validation_passed: false,
      },
      is_success: false,
      error_message: message,
    });

    throw new Error(message);
  };
  const fullName = String(address.full_name || "Customer").trim();

  const nameParts = fullName.split(/\s+/);
  const firstName = nameParts.shift() || "Customer";
  const lastName = nameParts.join(" ");

  const amount = Number(order.total_amount);
  const deliveryCharge = Number(order.delivery_charge || 0);
  const weight = Number(packageDetails?.weight);
  const length = Number(packageDetails?.length);
  const breadth = Number(packageDetails?.breadth);
  const height = Number(packageDetails?.height);

  if (
    !Number.isFinite(weight) ||
    weight <= 0 ||
    !Number.isFinite(length) ||
    length <= 0 ||
    !Number.isFinite(breadth) ||
    breadth <= 0 ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    await logShipmentValidationFailure(
      "Invalid shipment package dimensions or weight",
    );
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    await logShipmentValidationFailure("Invalid order total amount");
  }

  if (
    !Number.isFinite(deliveryCharge) ||
    deliveryCharge < 0 ||
    deliveryCharge > amount
  ) {
    await logShipmentValidationFailure("Invalid delivery charge");
  }

  const isPaid = String(order.payment_status || "").toUpperCase() === "PAID";

  if (!Array.isArray(items) || items.length === 0) {
    await logShipmentValidationFailure("No valid order items provided");
  }

  const orderItems = [];

  for (const item of items) {
    const qty = Number(item?.qty);
    const price = Number(item?.price);

    if (!Number.isFinite(qty) || qty <= 0) {
      await logShipmentValidationFailure("Invalid order item quantity");
    }

    if (!Number.isFinite(price) || price < 0) {
      await logShipmentValidationFailure("Invalid order item price");
    }

    orderItems.push({
      name: String(item.name),
      sku: String(item.sku),
      units: qty,
      selling_price: price,
    });
  }

  // Existing Shiprocket payload is preserved.
  const payload = {
    order_id: String(order.id),
    order_date: new Date().toISOString().slice(0, 10),

    pickup_location: warehouse.name,

    billing_customer_name: firstName,
    billing_last_name: lastName,
    billing_address: address.address_line1,
    billing_address_2: address.address_line2 || "",
    billing_city: address.city,
    billing_state: address.state,
    billing_country: "India",
    billing_pincode: String(address.postal_code),
    billing_email: order.email || address.email || "",
    billing_phone: String(address.phone),

    shipping_is_billing: true,
    order_items: orderItems,

    payment_method: isPaid ? "Prepaid" : "COD",
    shipping_charges: deliveryCharge,
    sub_total: amount,

    weight,
    length,
    breadth,
    height,
  };

  console.log("SHIPROCKET ORDER REQUEST SUMMARY:", {
    order_id: order?.id,
    order_items_count: payload.order_items?.length || 0,
    payment_method: payload.payment_method,
    sub_total: payload.sub_total,
    pickup_location: payload.pickup_location,
    billing_details_masked: true,
    shipping_details_masked: true,
  });

  // Safe request summary: never store customer information.
  const safeRequestPayload = {
    order_id: payload.order_id,
    order_date: payload.order_date,
    pickup_location: payload.pickup_location,
    billing_details_masked: true,
    shipping_is_billing: payload.shipping_is_billing,
    item_count: Array.isArray(payload.order_items)
      ? payload.order_items.length
      : 0,
    payment_method: payload.payment_method,
    shipping_charges: payload.shipping_charges,
    sub_total: payload.sub_total,
    weight: payload.weight,
    length: payload.length,
    breadth: payload.breadth,
    height: payload.height,
  };
  // =====================================================
  // CHECK EXISTING SHIPMENT BEFORE CREATING A NEW ONE
  // =====================================================
  const logShipmentRecoveryFailure = async (
    message,
    stage = "EXISTING_SHIPMENT_CHECK",
  ) => {
    await saveShiprocketLog({
      order_id: String(order.id),
      operation: "SHIPMENT_RECOVERY_CHECK",
      response_payload: {
        stage,
        recovery_allowed: false,
        manual_verification_required: true,
      },
      is_success: false,
      error_message: message,
    });

    throw new Error(message);
  };
  const localShipment = await findExistingShipment(order.id);

  const previousShipmentAttempt = await findPreviousShipmentAttempt(order.id);

  const existingShiprocketOrder = await findShiprocketOrder(order.id);

  // A local shipment exists, but Shiprocket did not return it.
  if (localShipment && !existingShiprocketOrder) {
    await logShipmentRecoveryFailure(
      "An existing shipment was found in local records but could not be verified in Shiprocket. Shipment creation stopped.",
    );
  }

  // Prevent duplicate creation after an uncertain previous attempt.
  if (previousShipmentAttempt && !existingShiprocketOrder) {
    await logShipmentRecoveryFailure(
      "A previous Shiprocket shipment creation attempt exists, but the shipment could not be verified. Manual reconciliation is required before retrying.",
    );
  }

  // Check the existing Shiprocket order.
  if (existingShiprocketOrder) {
    const existingStatus = String(existingShiprocketOrder.status || "")
      .trim()
      .toUpperCase();

    // Do not recreate cancelled shipments automatically.
    if (
      existingStatus === "CANCELED" ||
      existingStatus === "CANCELLED" ||
      Number(existingShiprocketOrder.status_code) === 5
    ) {
      await logShipmentRecoveryFailure(
        "An existing Shiprocket order has been cancelled. Manual verification is required before creating another shipment.",
      );
    }

    // Verify the existing shipment.
    const existingShipments = existingShiprocketOrder.shipments;

    if (!Array.isArray(existingShipments) || existingShipments.length !== 1) {
      await logShipmentRecoveryFailure(
        "Unable to identify a unique existing Shiprocket shipment.",
      );
    }

    const existingShipment = existingShipments[0];

    if (!existingShipment.id || !existingShiprocketOrder.id) {
      await logShipmentRecoveryFailure(
        "Existing Shiprocket shipment or order ID is missing.",
      );
    }

    // Cross-check with the local shipment record.
    if (
      localShipment &&
      (String(localShipment.shipment_id) !== String(existingShipment.id) ||
        String(localShipment.shiprocket_order_id) !==
          String(existingShiprocketOrder.id))
    ) {
      await logShipmentRecoveryFailure(
        "Local and Shiprocket shipment records do not match.",
      );
    }

    // Stop cancelled shipments.
    if (Number(existingShipment.status) === 8) {
      await logShipmentRecoveryFailure(
        "The existing Shiprocket shipment has been cancelled.",
      );
    }

    // Verify dimensions and weight.
    const existingDimensions = String(existingShipment.dimensions || "")
      .split("x")
      .map((value) => Number(value.trim()));

    const expectedDimensions = [length, breadth, height];

    const dimensionsMatch =
      existingDimensions.length === 3 &&
      existingDimensions.every(
        (value, index) =>
          Number.isFinite(value) &&
          Math.abs(value - expectedDimensions[index]) < 0.001,
      );

    const weightMatches =
      Number.isFinite(Number(existingShipment.weight)) &&
      Math.abs(Number(existingShipment.weight) - weight) < 0.001;

    const pickupMatches =
      String(existingShiprocketOrder.pickup_location || "").trim() ===
      String(payload.pickup_location).trim();

    if (!dimensionsMatch || !weightMatches || !pickupMatches) {
      await logShipmentRecoveryFailure(
        "Existing Shiprocket shipment details do not match the current packaging or pickup location.",
      );
    }

    // Extract existing AWB.
    const existingAwb = String(existingShipment.awb || "").trim();

    // Check the previously recorded successful AWB assignment.
    const previousAwbResult = await pool.query(
      `
    SELECT
      awb_code,
      request_payload->>'shipment_id' AS shipment_id,
      response_payload->>'courier_name' AS courier_name
    FROM public.shiprocket_log
    WHERE order_id = $1
      AND operation = 'AWB_ASSIGNMENT_RESULT'
      AND is_success = TRUE
      AND awb_code IS NOT NULL
    ORDER BY created_at DESC, id DESC
    LIMIT 1
    `,
      [String(order.id)],
    );

    const localAwb = previousAwbResult.rows[0] || null;

    // Cross-check existing AWB against local records.
    if (localAwb) {
      if (String(localAwb.shipment_id) !== String(existingShipment.id)) {
        await logShipmentRecoveryFailure(
          "Existing AWB belongs to a different shipment.",
        );
      }

      if (String(localAwb.awb_code).trim() !== existingAwb) {
        await logShipmentRecoveryFailure(
          "Local AWB and Shiprocket AWB do not match.",
        );
      }
    }

    // Existing AWB recovery remains blocked.
    if (existingAwb) {
      await logShipmentRecoveryFailure(
        "Existing AWB found. Shipment recovery requires verification.",
      );
    }

    // Check whether AWB assignment was previously attempted.
    const previousAwbAttempt = await findPreviousAwbAttempt(
      order.id,
      existingShipment.id,
    );

    if (previousAwbAttempt) {
      await logShipmentRecoveryFailure(
        "A previous AWB assignment attempt exists. Verify the shipment in Shiprocket before retrying AWB assignment.",
      );
    }

    // Recovery remains blocked until eligibility is verified.
    await logShipmentRecoveryFailure(
      "Existing shipment found without AWB. AWB assignment eligibility must be verified.",
    );
  }
  // 1. Create the Shiprocket order.Attempt
  await saveShiprocketLog({
    order_id: String(order.id),
    operation: "CREATE_SHIPMENT_ATTEMPT",
    request_payload: safeRequestPayload,
    response_payload: {
      attempt_recorded: true,
      outcome: "PENDING",
    },
    is_success: true,
    required: true,
  });
  // 1. Create the Shiprocket order
  let orderResponse;

  try {
    orderResponse = await axios.post(
      `${BASE_URL}/orders/create/adhoc`,
      payload,
      { headers },
    );
  } catch (error) {
    void logException(error);

    await saveShiprocketLog({
      order_id: String(order.id),
      operation: "CREATE_SHIPMENT",
      request_payload: safeRequestPayload,
      response_payload: {
        response_received: Boolean(error.response?.data),
        response_keys:
          error.response?.data && typeof error.response.data === "object"
            ? Object.keys(error.response.data)
            : [],
      },
      http_status: error.response?.status || null,
      is_success: false,
      error_message: "Shiprocket shipment creation request failed",
    });

    console.error("SHIPROCKET ORDER CREATION FAILED:", error.message);

    throw error;
  }

  // Extract the provider identifiers.
  const shiprocketOrderId = orderResponse.data?.order_id || null;

  const returnedShipmentId = orderResponse.data?.shipment_id || null;

  // Save the provider response before continuing.
  await saveShiprocketLog({
    order_id: String(order.id),
    operation: "CREATE_SHIPMENT",
    request_payload: safeRequestPayload,
    response_payload: {
      order_id: shiprocketOrderId,
      shipment_id: returnedShipmentId,
      status: orderResponse.data?.status || null,
      status_code: orderResponse.data?.status_code ?? null,
      awb_code: orderResponse.data?.awb_code || null,
      response_keys:
        orderResponse.data && typeof orderResponse.data === "object"
          ? Object.keys(orderResponse.data)
          : [],
    },
    http_status: orderResponse.status,
    is_success: Boolean(shiprocketOrderId && returnedShipmentId),
    error_message:
      shiprocketOrderId && returnedShipmentId
        ? null
        : "Shiprocket order ID or shipment ID is missing",
    required: true,
  });

  if (!shiprocketOrderId) {
    throw new Error(
      "Shiprocket order ID is missing. Manual verification is required.",
    );
  }

  if (returnedShipmentId) {
    console.log("SHIPROCKET ORDER CREATED SUCCESSFULLY");
  }

  // 2. Check whether Shiprocket returned a shipment ID.
  const shipmentId = orderResponse.data?.shipment_id;

  if (!shipmentId) {
    await saveShiprocketLog({
      order_id: String(order.id),
      operation: "CREATE_SHIPMENT_RESULT",
      request_payload: {
        shiprocket_order_id: orderResponse.data?.order_id || null,
      },
      response_payload: {
        shipment_id_returned: false,
        shipment_id: null,
      },
      http_status: orderResponse.status,
      is_success: false,
      error_message: "Shiprocket order response did not contain a shipment ID",
    });

    throw new Error(
      "Shiprocket did not return a shipment ID. Verify the existing Shiprocket order before retrying.",
    );
  }

  await saveShiprocketLog({
    order_id: String(order.id),
    operation: "CREATE_SHIPMENT_RESULT",
    request_payload: {
      shiprocket_order_id: orderResponse.data?.order_id || null,
    },
    response_payload: {
      shipment_id_returned: true,
      shipment_id: shipmentId,
    },
    http_status: orderResponse.status,
    is_success: true,
  });

  // Verify the newly created shipment before assigning AWB.
  // const verifiedOrder = await findShiprocketOrder(order.id);
  // Allow time for Shiprocket order synchronization.
  let verifiedOrder = null;

  const maxAttempts = 5;
  const retryDelay = 2000;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    console.log(`SHIPROCKET ORDER VERIFICATION: ${attempt}/${maxAttempts}`);

    verifiedOrder = await findShiprocketOrder(order.id);

    if (verifiedOrder) {
      console.log("SHIPROCKET ORDER VERIFIED SUCCESSFULLY");
      break;
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
    }
  }
  if (!verifiedOrder) {
    await logShipmentRecoveryFailure(
      "Newly created Shiprocket order could not be verified.",
      "PRE_AWB_VERIFICATION",
    );
  }

  if (String(verifiedOrder.id) !== String(shiprocketOrderId)) {
    await logShipmentRecoveryFailure(
      "Created Shiprocket order ID does not match the verified order.",
      "PRE_AWB_VERIFICATION",
    );
  }

  const verifiedShipments = verifiedOrder.shipments;

  if (!Array.isArray(verifiedShipments) || verifiedShipments.length !== 1) {
    await logShipmentRecoveryFailure(
      "Unable to verify a unique Shiprocket shipment.",
      "PRE_AWB_VERIFICATION",
    );
  }

  const verifiedShipment = verifiedShipments[0];

  if (String(verifiedShipment.id) !== String(shipmentId)) {
    await logShipmentRecoveryFailure(
      "Created shipment ID does not match the verified shipment.",
      "PRE_AWB_VERIFICATION",
    );
  }

  const verifiedStatus = String(verifiedOrder.status || "")
    .trim()
    .toUpperCase();

  if (
    verifiedStatus === "CANCELED" ||
    verifiedStatus === "CANCELLED" ||
    Number(verifiedOrder.status_code) === 5 ||
    Number(verifiedShipment.status) === 8
  ) {
    await logShipmentRecoveryFailure(
      "Cancelled Shiprocket shipment cannot be assigned an AWB.",
      "PRE_AWB_VERIFICATION",
    );
  }

  const verifiedAwb = String(verifiedShipment.awb || "").trim();

  if (verifiedAwb || orderResponse.data?.awb_code) {
    await logShipmentRecoveryFailure(
      "An AWB already exists or was returned during creation. Verify existing AWB before proceeding.",
      "PRE_AWB_VERIFICATION",
    );
  }

  const previousAwbAttempt = await findPreviousAwbAttempt(order.id, shipmentId);

  if (previousAwbAttempt) {
    await logShipmentRecoveryFailure(
      "A previous AWB assignment attempt exists. Manual verification is required.",
      "PRE_AWB_VERIFICATION",
    );
  }

  // All existing pre-AWB verification checks passed.
  await saveShiprocketLog({
    order_id: String(order.id),
    operation: "PRE_AWB_VERIFICATION",
    request_payload: {
      shiprocket_order_id: shiprocketOrderId,
      shipment_id: shipmentId,
    },
    response_payload: {
      verification_passed: true,
      existing_awb_found: false,
      previous_awb_attempt_found: false,
    },
    is_success: true,
  });
  // 3. Request courier/AWB assignment.
  const awbPayload = {
    shipment_id: shipmentId,
  };

  // Record the AWB assignment attempt before calling Shiprocket.
  await saveShiprocketLog({
    order_id: String(order.id),
    operation: "AWB_ASSIGNMENT_ATTEMPT",
    request_payload: {
      shipment_id: shipmentId,
    },
    response_payload: {
      attempt_recorded: true,
      outcome: "PENDING",
    },
    is_success: true,
    required: true,
  });

  let awbResponse;

  // 1. Call the AWB assignment API.
  try {
    awbResponse = await axios.post(
      `${BASE_URL}/courier/assign/awb`,
      awbPayload,
      { headers },
    );
  } catch (error) {
    void logException(error);
    // API request failed.
    await saveShiprocketLog({
      order_id: String(order.id),
      operation: "AWB_ASSIGNMENT",
      request_payload: {
        shipment_id: shipmentId,
      },
      response_payload: {
        response_received: Boolean(error.response?.data),
        response_keys:
          error.response?.data && typeof error.response.data === "object"
            ? Object.keys(error.response.data)
            : [],
      },
      http_status: error.response?.status || null,
      is_success: false,
      error_message: "Shiprocket AWB assignment request failed",
    });

    // AWB result also failed.
    await saveShiprocketLog({
      order_id: String(order.id),
      operation: "AWB_ASSIGNMENT_RESULT",
      request_payload: {
        shipment_id: shipmentId,
      },
      response_payload: {
        awb_returned: false,
      },
      http_status: error.response?.status || null,
      is_success: false,
      error_message: "AWB assignment request failed",
    });

    console.error("SHIPROCKET AWB ASSIGNMENT FAILED:", error.message);

    throw error;
  }

  // 2. Extract AWB and courier details.
  const rawAwbCode =
    awbResponse.data?.response?.data?.awb_code ||
    awbResponse.data?.awb_code ||
    null;

  const awbCode =
    typeof rawAwbCode === "string" || typeof rawAwbCode === "number"
      ? String(rawAwbCode).trim() || null
      : null;

  const courierName =
    awbResponse.data?.response?.data?.courier_name ||
    awbResponse.data?.courier_name ||
    null;
  // =====================================================
  // SAFE AWB RESPONSE DIAGNOSTICS
  // =====================================================

  const awbResponseBody = awbResponse.data || {};

  const awbResponseDetails = awbResponseBody.response?.data || {};

  const safeStatus = (value) => {
    if (typeof value === "boolean") return value;

    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }

    if (typeof value === "string" && /^\d{1,5}$/.test(value)) {
      return value;
    }

    return null;
  };

  const providerMessages = [
    awbResponseBody.message,
    awbResponseBody.error,
    awbResponseBody.response?.message,
    awbResponseDetails.message,
    awbResponseDetails.error,
    awbResponseDetails.awb_assign_error,
  ]
    .filter((value) => typeof value === "string")
    .join(" ")
    .toLowerCase();

  let awbFailureReason = null;

  if (!awbCode) {
    if (/insufficient|low balance|recharge|wallet/.test(providerMessages)) {
      awbFailureReason = "WALLET_OR_BALANCE_ERROR";
    } else if (
      /not serviceable|unserviceable|serviceability/.test(providerMessages)
    ) {
      awbFailureReason = "COURIER_NOT_SERVICEABLE";
    } else if (/already assigned|already generated/.test(providerMessages)) {
      awbFailureReason = "AWB_ALREADY_ASSIGNED";
    } else if (/courier/.test(providerMessages)) {
      awbFailureReason = "COURIER_ASSIGNMENT_ERROR";
    } else if (/shipment/.test(providerMessages)) {
      awbFailureReason = "SHIPMENT_ERROR";
    } else {
      awbFailureReason = "UNKNOWN_AWB_ERROR";
    }
  }

  const safeAwbDiagnostics = {
    awb_assign_status: safeStatus(
      awbResponseBody.awb_assign_status ?? awbResponseDetails.awb_assign_status,
    ),
    status_code: safeStatus(
      awbResponseBody.status_code ?? awbResponseDetails.status_code,
    ),
    awb_returned: Boolean(awbCode),
    courier_returned: Boolean(courierName),
    failure_reason: awbFailureReason,
    response_keys: Object.keys(awbResponseBody),
    nested_response_keys: Object.keys(awbResponseDetails),
  };

  console.log("SHIPROCKET AWB RESPONSE DIAGNOSTICS:", safeAwbDiagnostics);

  // 3. Record AWB assignment API response.
  await saveShiprocketLog({
    order_id: String(order.id),
    operation: "AWB_ASSIGNMENT",

    request_payload: {
      shipment_id: shipmentId,
    },

    response_payload: {
      response_received: true,
      ...safeAwbDiagnostics,
    },

    http_status: awbResponse.status,

    is_success: Boolean(awbCode),

    error_message: awbCode ? null : awbFailureReason,
  });

  // 4. Record actual AWB assignment result.
  await saveShiprocketLog({
    order_id: String(order.id),
    operation: "AWB_ASSIGNMENT_RESULT",

    awb_code: awbCode,

    request_payload: {
      shipment_id: shipmentId,
    },

    response_payload: {
      ...safeAwbDiagnostics,
      awb_code: awbCode,
      courier_name: courierName,
    },

    http_status: awbResponse.status,

    is_success: Boolean(awbCode),

    error_message: awbCode
      ? null
      : `AWB assignment failed: ${awbFailureReason}`,

    required: true,
  });

  // 5. Stop if AWB is missing.
  // This is outside the API catch block to avoid duplicate logs.
  if (!awbCode) {
    throw new Error(
      "Shiprocket AWB assignment completed without returning an AWB code",
    );
  }

  // 6. Preserve the original return structure.
  return {
    order: orderResponse.data,
    awb: awbResponse.data,
    shipment_id: shipmentId,
    awb_code: awbCode,
    courier_name: courierName,
  };
};
// =====================================================
// SAVE SHIPMENT MOVEMENT EVENTS
// =====================================================

const saveShipmentMovementEvents = async ({ orderId, awb, trackingData }) => {
  try {
    const normalizedAwb = String(awb || "").trim();

    if (!normalizedAwb) {
      return;
    }
    const trackedAwb = String(
      trackingData?.shipment_track?.[0]?.awb_code || "",
    ).trim();

    // Do not associate tracking movements with an incorrect AWB.
    if (trackedAwb && trackedAwb !== normalizedAwb) {
      await saveShiprocketLog({
        order_id: orderId ? String(orderId) : null,
        operation: "SHIPMENT_MOVEMENT",
        awb_code: normalizedAwb,
        is_success: false,
        error_message: "Tracking response AWB does not match the requested AWB",
      });

      return;
    }
    const activities = trackingData?.shipment_track_activities;

    if (!Array.isArray(activities)) {
      return;
    }

    for (const activity of activities) {
      const eventDate = String(activity?.date || "").trim();

      const statusCode = String(activity?.["sr-status"] ?? "").trim();

      const activityCode = String(activity?.status ?? "").trim();

      // Validate operational fields before logging.
      const validEventDate = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(
        eventDate,
      );

      const validStatusCode = /^\d{1,5}$/.test(statusCode);

      const validActivityCode = /^[A-Za-z0-9_-]{1,30}$/.test(activityCode);

      // Skip invalid or incomplete tracking activities.
      if (!validEventDate || (!validStatusCode && !validActivityCode)) {
        continue;
      }

      const safeStatusCode = validStatusCode ? statusCode : "";

      const safeActivityCode = validActivityCode ? activityCode : "";

      // Identify repeated provider events.
      const eventKey = JSON.stringify([
        normalizedAwb,
        eventDate,
        safeStatusCode,
        safeActivityCode,
      ]);

      const eventPayload = {
        event_key: eventKey,
        event_date: eventDate,
        status_code: safeStatusCode || null,
        activity_code: safeActivityCode || null,
        source: "TRACKING_API",
      };
      await pool.query(
        `
    INSERT INTO public.shiprocket_log (
      order_id,
      operation,
      awb_code,
      request_payload,
      response_payload,
      is_success
    )
    SELECT
      $1::varchar,
      'SHIPMENT_MOVEMENT',
      $2::varchar,
      $3::jsonb,
      $4::jsonb,
      TRUE
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.shiprocket_log
      WHERE awb_code = $2::varchar
        AND operation = 'SHIPMENT_MOVEMENT'
        AND response_payload->>'event_key' = $5::text
    )
  `,
        [
          orderId ? String(orderId) : null,
          normalizedAwb,
          JSON.stringify({
            awb: normalizedAwb,
          }),
          JSON.stringify(eventPayload),
          eventKey,
        ],
      );

      //   await pool.query(
      //     `
      //     INSERT INTO public.shiprocket_log (
      //       order_id,
      //       operation,
      //       awb_code,
      //       request_payload,
      //       response_payload,
      //       is_success
      //     )
      //     SELECT
      //       $1,
      //       'SHIPMENT_MOVEMENT',
      //       $2,
      //       $3::jsonb,
      //       $4::jsonb,
      //       TRUE
      //     WHERE NOT EXISTS (
      //       SELECT 1
      //       FROM public.shiprocket_log
      //       WHERE awb_code = $2
      //         AND operation = 'SHIPMENT_MOVEMENT'
      //         AND response_payload->>'event_key' = $5
      //     )
      //     `,
      //     [
      //       orderId ? String(orderId) : null,
      //       normalizedAwb,
      //       JSON.stringify({
      //         awb: normalizedAwb,
      //       }),
      //       JSON.stringify(eventPayload),
      //       eventKey,
      //     ],
      //   );
    }

    console.log("SHIPROCKET MOVEMENT EVENTS PROCESSED:", normalizedAwb);
  } catch (error) {
    console.error("SHIPROCKET MOVEMENT LOG ERROR:", error.message);

    await saveShiprocketLog({
      order_id: orderId ? String(orderId) : null,
      operation: "SHIPMENT_MOVEMENT",
      awb_code: String(awb || "").trim() || null,
      is_success: false,
      error_message: "Unable to record shipment movement events",
    });
  }
};
// =====================================================
// EXTRACT ACTUAL SHIPROCKET SHIPMENT STATUS
// =====================================================

const extractShiprocketStatus = (trackingResponse, expectedAwb) => {
  const normalizedAwb = String(expectedAwb || "").trim();

  if (!normalizedAwb) {
    return null;
  }

  const trackingData = trackingResponse?.tracking_data;

  if (!trackingData || Number(trackingData.track_status) !== 1) {
    return null;
  }

  if (!Array.isArray(trackingData.shipment_track)) {
    return null;
  }

  // Find the shipment matching our order's AWB.
  const matchingShipments = trackingData.shipment_track.filter(
    (shipment) => String(shipment?.awb_code || "").trim() === normalizedAwb,
  );

  if (matchingShipments.length !== 1) {
    return null;
  }

  const shipment = matchingShipments[0];

  // Receive the actual status from Shiprocket.
  const actualStatus = shipment.current_status;

  if (typeof actualStatus !== "string" || !actualStatus.trim()) {
    return null;
  }

  return {
    status: actualStatus.trim(),
    status_code: trackingData.shipment_status ?? null,
    awb_code: normalizedAwb,
    courier_name: shipment.courier_name || null,
  };
};
// =====================================================
// TRACK SHIPMENT
// =====================================================

const trackShipment = async (awb, orderId = null) => {
  if (!awb) {
    throw new Error("AWB number is required for tracking");
  }

  const headers = await getHeaders();
  const normalizedAwb = String(awb).trim();

  try {
    const response = await axios.get(
      `${BASE_URL}/courier/track/awb/${encodeURIComponent(normalizedAwb)}`,
      { headers },
    );

    await saveShiprocketLog({
      order_id: orderId ? String(orderId) : null,

      operation: "TRACK_SHIPMENT",
      awb_code: normalizedAwb,
      request_payload: {
        awb: normalizedAwb,
      },
      response_payload: {
        track_status: response.data?.tracking_data?.track_status ?? null,
        shipment_status: response.data?.tracking_data?.shipment_status ?? null,
        current_status:
          response.data?.tracking_data?.shipment_track?.[0]?.current_status ??
          null,
        tracked_awb:
          response.data?.tracking_data?.shipment_track?.[0]?.awb_code ?? null,
        courier_name:
          response.data?.tracking_data?.shipment_track?.[0]?.courier_name ??
          null,
      },
      http_status: response.status,
      is_success: true,
    });

    console.log("SHIPROCKET TRACKING RESPONSE LOGGED");

    // Record individual shipment movement events.
    await saveShipmentMovementEvents({
      orderId,
      awb: normalizedAwb,
      trackingData: response.data?.tracking_data,
    });

    // Preserve the original Shiprocket response for existing callers.
    return response.data;
  } catch (error) {
    void logException(error);
    await saveShiprocketLog({
      order_id: orderId ? String(orderId) : null,

      operation: "TRACK_SHIPMENT",
      awb_code: normalizedAwb,
      request_payload: {
        awb: normalizedAwb,
      },
      response_payload: {
        response_received: Boolean(error.response?.data),
        response_keys:
          error.response?.data && typeof error.response.data === "object"
            ? Object.keys(error.response.data)
            : [],
      },
      http_status: error.response?.status || null,
      is_success: false,
      error_message: "Shiprocket tracking request failed",
    });

    console.error("SHIPROCKET TRACKING FAILED:", error.message);

    throw error;
  }
};
// =====================================================
// GET SHIPROCKET ORDER STATUS
// =====================================================

const getOrderStatus = async (shiprocketOrderId, orderId = null) => {
  if (!shiprocketOrderId) {
    throw new Error("Shiprocket order ID is required");
  }

  const headers = await getHeaders();
  const normalizedOrderId = String(shiprocketOrderId).trim();

  try {
    const response = await axios.get(
      `${BASE_URL}/orders/show/${encodeURIComponent(normalizedOrderId)}`,
      { headers },
    );

    const shiprocketOrder = response.data?.data || response.data || {};

    await saveShiprocketLog({
      order_id: orderId ? String(orderId) : null,
      operation: "GET_ORDER_STATUS",
      request_payload: {
        shiprocket_order_id: normalizedOrderId,
      },
      response_payload: {
        shiprocket_order_id: shiprocketOrder.order_id || normalizedOrderId,
        status: shiprocketOrder.status || null,
        status_code: shiprocketOrder.status_code ?? null,
      },
      http_status: response.status,
      is_success: true,
    });

    return {
      shiprocket_order_id: shiprocketOrder.order_id || normalizedOrderId,
      status: shiprocketOrder.status || null,
      status_code: shiprocketOrder.status_code ?? null,
    };
  } catch (error) {
    void logException(error);
    await saveShiprocketLog({
      order_id: orderId ? String(orderId) : null,
      operation: "GET_ORDER_STATUS",
      request_payload: {
        shiprocket_order_id: normalizedOrderId,
      },
      response_payload: {
        response_received: Boolean(error.response?.data),
      },
      http_status: error.response?.status || null,
      is_success: false,
      error_message: "Shiprocket order status request failed",
    });

    console.error("SHIPROCKET ORDER STATUS FAILED:", error.message);
    throw error;
  }
};
// =====================================================
// EXPORTS
// =====================================================

module.exports = {
  login,
  createShipment,
  trackShipment,
  getPickupLocationByPincode,
  saveShiprocketLog,
  getOrderStatus,
  findExistingShipment,
  findShiprocketOrder,
  extractShiprocketStatus,
};
