const { logException } = require("../utils/exceptionLogger.js");
const pool = require("../../db");

// =====================================================
// HELPER: VALIDATE PUBLIC USER ID
// =====================================================

const getPublicUserId = (userId) => {
  const publicUserId =
    userId != null ? String(userId).trim() : "";

  if (!publicUserId) {
    throw new Error("User ID is required");
  }

  return publicUserId;
};


// =====================================================
// 1. GET USER WISHLIST
// =====================================================

const getWishlist = async (userId) => {
  const publicUserId = getPublicUserId(userId);

  const result = await pool.query(
    `
      SELECT public.fun_mob_wishlist_get($1) AS data;
    `,
    [publicUserId]
  );

  return result.rows[0]?.data || [];
};


// =====================================================
// 2. ADD PRODUCT TO WISHLIST
// =====================================================

const addToWishlist = async (userId, productId) => {
  const publicUserId = getPublicUserId(userId);

  const result = await pool.query(
    `
      SELECT public.fun_mob_wishlist_add(
        $1,
        $2
      ) AS data;
    `,
    [
      publicUserId,
      productId,
    ]
  );

  return result.rows[0]?.data || null;
};


// =====================================================
// 3. REMOVE PRODUCT FROM WISHLIST
// =====================================================

const removeFromWishlist = async (userId, productId) => {
  const publicUserId = getPublicUserId(userId);

  const result = await pool.query(
    `
      SELECT public.fun_mob_wishlist_remove(
        $1,
        $2
      ) AS data;
    `,
    [
      publicUserId,
      productId,
    ]
  );

  return result.rows[0]?.data || null;
};


// =====================================================
// 4. SAVE FOR LATER
// =====================================================

const saveForLater = async (userId, cartId) => {
  const publicUserId = getPublicUserId(userId);

  try {
    const result = await pool.query(
      `
        SELECT public.fun_mob_wishlist_save_for_later(
          $1,
          $2
        ) AS data;
      `,
      [
        publicUserId,
        cartId,
      ]
    );

    return result.rows[0]?.data || null;

  } catch (error) {
    void logException(error);
    throw error;
  }
};


// =====================================================
// EXPORTS
// =====================================================

module.exports = {
  getWishlist,
  addToWishlist,
  removeFromWishlist,
  saveForLater,
};