
const pool = require("../../db");

// =====================================================
// 1. FIND COUPON BY CODE
// =====================================================

const findByCode = async (couponCode) => {
  const result = await pool.query(
    `
    SELECT public.fun_mob_coupon_find_by_code($1) AS result
    `,
    [couponCode]
  );

  return result.rows[0]?.result ?? null;
};

// =====================================================
// 2. CHECK SUCCESSFUL COUPON USE
// =====================================================

const hasSuccessfulUseForUser = async ({
  userId,
  couponId,
  excludePaymentId = null,
  client = pool,
}) => {
  if (!userId || !couponId) {
    throw new Error("User ID and coupon ID are required");
  }

  const result = await client.query(
    `
    SELECT public.fun_mob_coupon_has_successful_use(
      $1, $2, $3
    ) AS has_used_coupon
    `,
    [
      String(userId).trim(),
      couponId,
      excludePaymentId,
    ]
  );

  return result.rows[0].has_used_coupon;
};

// =====================================================
// 3. CREATE COUPON TRANSACTION
// =====================================================

const createTransaction = async (
  {
    transactionId,
    userId,
    orderId,
    paymentId,
    couponId,
    status = "APPLIED",
    createdBy = null,
    updatedBy = null,
  },
  client = pool
) => {
  try {
    const result = await client.query(
      `
      SELECT public.fun_mob_coupon_create_transaction(
        $1, $2, $3, $4, $5, $6, $7, $8
      ) AS result
      `,
      [
        transactionId,
        userId,
        orderId,
        paymentId,
        couponId,
        status,
        createdBy,
        updatedBy,
      ]
    );

    return result.rows[0]?.result ?? null;
  } catch (error) {
    if (
      error.message &&
      error.message.includes("COUPON_ALREADY_USED")
    ) {
      const couponError = new Error(
        "You have already used this coupon"
      );

      couponError.code = "COUPON_ALREADY_USED";

      throw couponError;
    }

    throw error;
  }
};

// =====================================================
// 4. GET AVAILABLE COUPONS
// =====================================================

const findAvailableForUser = async (userId) => {
  const result = await pool.query(
    `
    SELECT public.fun_mob_coupon_find_available_for_user($1)
      AS result
    `,
    [userId ? String(userId).trim() : null]
  );

  return result.rows[0]?.result ?? [];
};

// =====================================================
// EXPORTS
// =====================================================

module.exports = {
  findByCode,
  hasSuccessfulUseForUser,
  createTransaction,
  findAvailableForUser,
};
