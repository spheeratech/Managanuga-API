const pool = require("../../db");
const normalizeDefaultFlag = (value) =>
  value === true ||
  value === 1 ||
  ["true", "1"].includes(
    String(value ?? "")
      .trim()
      .toLowerCase(),
  );

/**
 * Resolve a public user_id (MGU...) and verify that the user exists.
 */
const resolvePublicUserId = async (publicUserId) => {
  if (!publicUserId) return null;

  const result = await pool.query(
    `SELECT * FROM public.fun_mob_resolve_public_user_id($1)`,
    [String(publicUserId)],
  );

  return result.rows[0] || null;
};

/**
 * Create address for an authenticated user.
 */
const createAddress = async (addressData) => {
  const publicUserId = addressData.user_id;

  if (!publicUserId) {
    throw new Error("user_id is required");
  }

  const user = await resolvePublicUserId(publicUserId);

  if (!user) {
    throw new Error(`User not found for user_id: ${publicUserId}`);
  }

  const values = [
    user.user_id,
    addressData.address_type || "HOME",
    addressData.full_name,
    addressData.phone,
    addressData.address_line1,
    addressData.address_line2 || null,
    addressData.city,
    addressData.state,
    addressData.country || "India",
    addressData.postal_code,
    normalizeDefaultFlag(addressData.is_default),
  ];

  const result = await pool.query(
    `
    SELECT * FROM public.fun_mob_create_address(
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9, $10, $11
    )
    `,
    values,
  );

  return result.rows[0];
};

/**
 * Get addresses belonging only to the authenticated user.
 */
const getAddresses = async (filters = {}) => {
  if (!filters.user_id) {
    throw new Error("user_id is required");
  }

  const result = await pool.query(
    `SELECT * FROM public.fun_mob_get_addresses($1, $2)`,
    [String(filters.user_id), filters.city || null],
  );

  return result.rows;
};

/**
 * Update an address only when it belongs to the authenticated user.
 * user_id cannot be changed through this function.
 */
const updateAddress = async (id, data, userId) => {
  if (!userId) {
    throw new Error("Authenticated user is required");
  }

  const allowedFields = [
    "address_type",
    "full_name",
    "phone",
    "address_line1",
    "address_line2",
    "city",
    "state",
    "country",
    "postal_code",
    "is_default",
  ];

  const fields = [];
  const values = [];

  for (const field of allowedFields) {
    if (Object.prototype.hasOwnProperty.call(data, field)) {
      fields.push(field);

      values.push(
        field === "is_default"
          ? normalizeDefaultFlag(data[field])
          : data[field],
      );
    }
  }

  if (fields.length === 0) {
    return null;
  }

  const filteredData = Object.fromEntries(
    fields.map((field, index) => [
      field,
      values[index] === undefined ? null : values[index],
    ]),
  );

  const result = await pool.query(
    `SELECT * FROM public.fun_mob_update_address($1, $2, $3)`,
    [id, String(userId), JSON.stringify(filteredData)],
  );

  return result.rows[0];
};

/**
 * Delete an address only when it belongs to the authenticated user.
 */
const deleteAddress = async (id, userId) => {
  if (!userId) {
    throw new Error("Authenticated user is required");
  }

  const result = await pool.query(
    `SELECT * FROM public.fun_mob_delete_address($1, $2)`,
    [id, String(userId)],
  );

  return result.rows[0];
};

/**
 * Get default address by public user_id.
 */
const getDefaultAddress = async (userId) => {
  if (!userId) {
    throw new Error("user_id is required");
  }

  const result = await pool.query(
    `SELECT * FROM public.fun_mob_get_default_address($1)`,
    [String(userId)],
  );

  return result.rows[0];
};

module.exports = {
  createAddress,
  getAddresses,
  updateAddress,
  deleteAddress,
  getDefaultAddress,
};
