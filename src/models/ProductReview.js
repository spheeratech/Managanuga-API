const { logException } = require("../utils/exceptionLogger.js");
const pool = require("../../db");

/* --------------------------------
   CREATE SINGLE PRODUCT REVIEW
   Existing product-detail review
-------------------------------- */
const createReview = async (productId, userId, rating, review) => {
  const result = await pool.query(
    `
    SELECT * FROM public.fun_mob_create_review(
      $1, $2, $3, $4
    )
    `,
    [productId, userId, rating, review],
  );

  return result.rows[0];
};

/* --------------------------------
   CREATE ORDER REVIEW
   One review per order.
   The same review is applied to
   every product in that order.
-------------------------------- */
const createOrderReview = async (orderId, userId, rating, review) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Resolve public user ID
    const userResult = await client.query(
      `
  SELECT *
  FROM public.fun_mob_create_order_review_resolve_user($1)
  `,
      [String(userId).trim()],
    );

    if (userResult.rows.length === 0) {
      throw new Error("User not found");
    }

    const publicUserId = String(userResult.rows[0].user_id).trim();

    // Verify order ownership and lock the order row.
    // This prevents simultaneous duplicate submissions.
    const orderResult = await client.query(
      `
  SELECT *
  FROM public.fun_mob_create_order_review_lock_order($1, $2)
  `,
      [Number(orderId), publicUserId],
    );

    if (orderResult.rows.length === 0) {
      throw new Error("Order not found or does not belong to this user");
    }
    // Reject if this order has already been reviewed.
    const existingReview = await client.query(
      `
  SELECT *
  FROM public.fun_mob_create_order_review_check_existing($1, $2)
  `,
      [Number(orderId), publicUserId],
    );

    if (existingReview.rows.length > 0) {
      const error = new Error("You have already reviewed this order");
      error.code = "ORDER_REVIEW_EXISTS";
      throw error;
    }
    // Get actual product IDs from order variant IDs.
    const productsResult = await client.query(
      `
  SELECT *
  FROM public.fun_mob_create_order_review_get_products($1)
  `,
      [Number(orderId)],
    );

    if (productsResult.rows.length === 0) {
      throw new Error("No products found in this order");
    }

    const reviewedProducts = [];
    // Insert the same order review for each product.
    for (const item of productsResult.rows) {
      const result = await client.query(
        `
    SELECT *
    FROM public.fun_mob_create_order_review(
      $1, $2, $3, $4, $5
    )
    `,
        [
          Number(item.product_id),
          publicUserId,
          Number(rating),
          review || null,
          Number(orderId),
        ],
      );

      reviewedProducts.push(result.rows[0]);
    }

    await client.query("COMMIT");

    return {
      orderId: Number(orderId),
      productsReviewed: reviewedProducts.length,
      reviews: reviewedProducts,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    void logException(error);
    throw error;
  } finally {
    client.release();
  }
};

/* --------------------------------
   GET REVIEW BY ORDER
-------------------------------- */
const getOrderReview = async (orderId, userId) => {
  const publicUserId = String(userId).trim();

  const orderResult = await pool.query(
    `
  SELECT *
  FROM public.fun_mob_get_order_review_verify_order($1, $2)
  `,
    [Number(orderId), publicUserId],
  );

  if (orderResult.rows.length === 0) {
    throw new Error("Order not found or does not belong to this user");
  }

  const result = await pool.query(
    `
  SELECT *
  FROM public.fun_mob_get_order_review($1, $2)
  `,
    [Number(orderId), publicUserId],
  );

  return result.rows[0] || null;
};

/* --------------------------------
   GET PRODUCT REVIEWS
-------------------------------- */
const getReviewsByProductId = async (productId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_mob_get_reviews_by_product_id($1)
    `,
    [productId],
  );

  return result.rows;
};

/* --------------------------------
   GET PRODUCT RATING
-------------------------------- */
const getProductRating = async (productId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_mob_get_product_rating($1)
    `,
    [productId],
  );

  return result.rows[0];
};

module.exports = {
  createReview,
  createOrderReview,
  getOrderReview,
  getReviewsByProductId,
  getProductRating,
};
