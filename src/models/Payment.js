
const pool = require("../../db");

// =====================================================
// 1. CREATE PAYMENT
// =====================================================
const createPayment = async (data) => {
  const query = `
    SELECT *
    FROM public.fun_mob_payment_create(
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9, $10, $11, $12
    );
  `;

  const values = [
    data.order_id != null ? String(data.order_id).trim() : null,
    data.tnx_order_id ?? null,
    data.payment_gateway ?? "RAZORPAY",
    data.actual_amount ?? null,
    data.payable_amount ?? null,
    data.status ?? "PENDING",
    data.payment_type ?? "ORDER",
    data.membership_plan_id ?? null,
    data.membership_id ?? null,
    data.fulfillment_data ?? null,
    data.fulfillment_status ?? "PENDING",
    data.created_by != null ? String(data.created_by).trim() : null,
  ];

  const result = await pool.query(query, values);
  return result.rows[0] || null;
};


// =====================================================
// 2. GET ALL PAYMENTS
// =====================================================
const getPayments = async () => {
  const result = await pool.query(`
    SELECT *
    FROM public.fun_mob_payment_get_all();
  `);

  return result.rows;
};


// =====================================================
// 3. GET PAYMENT BY ID
// =====================================================
const getPaymentById = async (id) => {
  const result = await pool.query(
    `
      SELECT *
      FROM public.fun_mob_payment_get_by_id($1);
    `,
    [id]
  );

  return result.rows[0] || null;
};


// =====================================================
// 4. GET PAYMENTS BY USER ID
// =====================================================
const getPaymentsByUserId = async (userId) => {
  const result = await pool.query(
    `
      SELECT *
      FROM public.fun_mob_payment_get_by_user_id($1);
    `,
    [String(userId).trim()]
  );

  return result.rows;
};


// =====================================================
// 5. GET PAYMENTS BY USER ID AND ORDER ID
// =====================================================
const getPaymentsByUserAndOrderId = async (userId, orderId) => {
  const result = await pool.query(
    `
      SELECT *
      FROM public.fun_mob_payment_get_by_user_order($1, $2);
    `,
    [
      String(userId).trim(),
      String(orderId).trim(),
    ]
  );

  return result.rows;
};


// =====================================================
// 6. UPDATE PAYMENT BY TRANSACTION ORDER ID
// =====================================================
const updateByTnxOrderId = async (
  tnx_order_id,
  data,
  suppliedClient = null
) => {
  const db = suppliedClient || pool;

  const query = `
    SELECT *
    FROM public.fun_mob_payment_update_by_tnx_order_id(
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9, $10, $11
    );
  `;

  const values = [
    data.status ?? null,
    data.payment_id ?? null,
    data.upi_transaction_id ?? null,
    data.method ?? null,
    data.actual_amount ?? null,
    data.payable_amount ?? null,
    tnx_order_id != null ? String(tnx_order_id).trim() : null,
    data.created_by != null ? String(data.created_by).trim() : null,
    data.payment_record_id ?? null,
    data.fulfillment_status ?? null,
    data.fulfillment_data ?? null,
  ];

  const result = await db.query(query, values);
  return result.rows[0] || null;
};


// =====================================================
// 7. LINK PAYMENT TO ORDER
// =====================================================
const linkPaymentToOrder = async ({
  paymentId,
  orderId,
  tnxOrderId,
  status,
}) => {
  const result = await pool.query(
    `
      SELECT *
      FROM public.fun_mob_payment_link_order(
        $1, $2, $3, $4
      );
    `,
    [
      paymentId,
      orderId != null ? String(orderId).trim() : null,
      tnxOrderId ?? null,
      status ?? null,
    ]
  );

  return result.rows[0] || null;
};


// =====================================================
// 8. CREATE OR UPDATE PAYMENT LOG
// =====================================================
const createPaymentLog = async (
  data,
  suppliedClient = null
) => {
  const db = suppliedClient || pool;

  const orderId =
    data.order_id != null ? Number(data.order_id) : null;

  if (orderId !== null && !Number.isInteger(orderId)) {
    throw new Error("Invalid payment log order_id");
  }

  const query = `
    SELECT *
    FROM public.fun_mob_payment_create_log(
      $1, $2, $3, $4, $5
    );
  `;

  const values = [
    data.user_id != null ? String(data.user_id).trim() : null,
    orderId,
    data.order_type ?? null,
    data.payment_request ?? null,
    data.payment_response ?? null,
  ];

  const result = await db.query(query, values);
  return result.rows[0] || null;
};


// =====================================================
// 9. UPDATE RAZORPAY ORDER ID
// =====================================================
const updateRazorpayOrderId = async ({
  paymentRecordId,
  razorpayOrderId,
  userId,
}) => {
  const result = await pool.query(
    `
      SELECT *
      FROM public.fun_mob_payment_update_razorpay_order_id(
        $1, $2, $3
      );
    `,
    [
      razorpayOrderId,
      String(userId).trim(),
      paymentRecordId,
    ]
  );

  if (!result.rows.length) {
    throw new Error(
      "Payment record not found or Razorpay order ID could not be updated"
    );
  }

  return result.rows[0];
};


// =====================================================
// EXPORTS
// =====================================================
module.exports = {
  createPayment,
  getPayments,
  getPaymentById,
  getPaymentsByUserId,
  getPaymentsByUserAndOrderId,
  updateByTnxOrderId,
  linkPaymentToOrder,
  createPaymentLog,
  updateRazorpayOrderId,
};
  