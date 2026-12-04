const pool = require("../../db");
// Find user by mobile number
const findOne = async ({ mobile }) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_mob_find_one($1)
    `,
    [mobile],
  );

  return result.rows[0];
};

// Find user by numeric user_login.id
const findById = async (userId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_mob_find_by_id($1)
    `,
    [userId],
  );

  return result.rows[0];
};

// Create user
//
// User creation should now happen through UserLogin.create()
// because user_login is the single source of truth.
//
// This function is kept for compatibility with any old
// controller that may still call User.create().
const create = async ({ mobile }) => {
  const roleResult = await pool.query(
    `
  SELECT *
  FROM public.fun_mob_create_get_user_role()
  `,
  );

  if (roleResult.rows.length === 0) {
    throw new Error("Active USER role not found in lkp_user_roles");
  }

  const result = await pool.query(
    `
  SELECT *
  FROM public.fun_mob_create_user($1, $2)
  `,
    [mobile, roleResult.rows[0].id],
  );

  return result.rows[0];
};

// Save / update Firebase Cloud Messaging token
const updateFcmToken = async (userId, fcmToken) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_mob_update_fcm_token($1, $2)
    `,
    [fcmToken, userId],
  );

  return result.rows[0];
};

module.exports = {
  findOne,
  findById,
  create,
  updateFcmToken,
};
