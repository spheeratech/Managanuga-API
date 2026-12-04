
const pool = require("../../db");

// =====================================================
// HELPER: NORMALIZE USER ID
// =====================================================

const normalizeUserId = (user_id) => {
  if (
    user_id === undefined ||
    user_id === null ||
    String(user_id).trim() === ""
  ) {
    throw new Error("User ID is required");
  }

  return String(user_id).trim();
};

// =====================================================
// HELPER: VALIDATE QUANTITY
// =====================================================

const validateQuantity = (quantity) => {
  const cleanQuantity = Number(quantity);

  if (
    !Number.isFinite(cleanQuantity) ||
    cleanQuantity <= 0
  ) {
    throw new Error("Quantity must be greater than zero");
  }

  return cleanQuantity;
};

// =====================================================
// HELPER: GET CART ITEM DETAILS
// =====================================================

const getCartItemDetails = async (cartId, user_id = null) => {
  const result = await pool.query(
    `SELECT public.fun_mob_cart_get_item_details($1, $2) AS result`,
    [cartId, user_id]
  );

  return result.rows[0]?.result ?? null;
};

// =====================================================
// 1. ADD CART ITEM
// =====================================================

const addItem = async (
  user_id,
  item_id,
  quantity = 1,
  variant_id = null
) => {
  const cleanUserId = normalizeUserId(user_id);

  if (
    item_id === undefined ||
    item_id === null ||
    !Number.isInteger(Number(item_id)) ||
    Number(item_id) <= 0
  ) {
    throw new Error("Valid product ID is required");
  }

  const cleanItemId = Number(item_id);
  const cleanQuantity = validateQuantity(quantity);

  let cleanVariantId = null;

  if (
    variant_id !== undefined &&
    variant_id !== null &&
    variant_id !== ""
  ) {
    cleanVariantId = Number(variant_id);

    if (
      !Number.isInteger(cleanVariantId) ||
      cleanVariantId <= 0
    ) {
      throw new Error("Invalid variant ID");
    }
  }

  const result = await pool.query(
    `SELECT public.fun_mob_cart_add_item($1, $2, $3, $4) AS result`,
    [
      cleanUserId,
      cleanItemId,
      cleanQuantity,
      cleanVariantId,
    ]
  );

  const cartItem = result.rows[0]?.result ?? null;

  if (!cartItem) {
    throw new Error(
      "Product or variant is unavailable, or requested quantity exceeds available stock"
    );
  }

  return cartItem;
};

// =====================================================
// 2. GET ALL CART ITEMS FOR USER
// =====================================================

const getItems = async (user_id) => {
  const cleanUserId = normalizeUserId(user_id);

  const result = await pool.query(
    `SELECT public.fun_mob_cart_get_items($1) AS result`,
    [cleanUserId]
  );

  return result.rows[0]?.result ?? [];
};

// =====================================================
// 3. GET CART ITEM BY ID
// =====================================================

const getItemById = async (id, user_id) => {
  const cleanUserId = normalizeUserId(user_id);

  const result = await pool.query(
    `SELECT public.fun_mob_cart_get_item_by_id($1, $2) AS result`,
    [id, cleanUserId]
  );

  return result.rows[0]?.result ?? null;
};

// =====================================================
// 4. UPDATE CART ITEM QUANTITY
// =====================================================

const updateItem = async (id, user_id, quantity) => {
  const cleanUserId = normalizeUserId(user_id);
  const cleanQuantity = validateQuantity(quantity);

  const result = await pool.query(
    `SELECT public.fun_mob_cart_update_item($1, $2, $3) AS result`,
    [
      id,
      cleanUserId,
      cleanQuantity,
    ]
  );

  const cartItem = result.rows[0]?.result ?? null;

  return cartItem;
};

// =====================================================
// 5. DELETE CART ITEM
// =====================================================

const deleteItem = async (id, user_id) => {
  const cleanUserId = normalizeUserId(user_id);

  const result = await pool.query(
    `SELECT public.fun_mob_cart_delete_item($1, $2) AS result`,
    [id, cleanUserId]
  );

  return result.rows[0]?.result ?? null;
};

// =====================================================
// 6. GET ALL CART ITEMS (ADMIN)
// =====================================================

const getAllItems = async () => {
  const result = await pool.query(
    `SELECT public.fun_mob_cart_get_all_items() AS result`
  );

  return result.rows[0]?.result ?? [];
};

// =====================================================
// 7. GET CART COUNT
// =====================================================

const getCartCount = async (user_id) => {
  const cleanUserId = normalizeUserId(user_id);

  const result = await pool.query(
    `SELECT public.fun_mob_cart_get_count($1) AS result`,
    [cleanUserId]
  );

  return Number(result.rows[0]?.result ?? 0);
};

// =====================================================
// EXPORTS
// =====================================================

module.exports = {
  getCartItemDetails,
  addItem,
  getItems,
  getItemById,
  updateItem,
  deleteItem,
  getAllItems,
  getCartCount,
};
