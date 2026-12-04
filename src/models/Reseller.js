const pool = require("../../db");

/*
 * ============================================================
 * GET CUSTOMERS
 * ============================================================
 */
const getCustomers = async (userId) => {
  const cleanUserId = String(userId).trim();

  /*
   * Find the requesting user's role.
   */
  const roleResult = await pool.query(
    `
  SELECT *
  FROM public.fun_mob_get_customers_user_role($1);
  `,
    [cleanUserId],
  );

  const currentUser = roleResult.rows[0];

  if (!currentUser) {
    return [];
  }

  /*
   * ============================================================
   * RESELLER CUSTOMERS — ROLE 4
   * ============================================================
   *
   * Uses the corrected database function:
   * public.get_customers_by_referalid(character varying)
   *
   * The function returns customers, their membership plan,
   * and membership status.
   */
  if (Number(currentUser.role) === 4) {
    const result = await pool.query(
      `
      SELECT *
      FROM public.get_customers_by_referalid($1);
      `,
      [cleanUserId],
    );

    return result.rows;
  }

  /*
   * ============================================================
   * VENDOR CUSTOMERS — ROLE 3
   * ============================================================
   * Customer relationship:
   * user_login.assigned_by = vendor.user_id
   * Uses payable_amount from orders, avoiding references to
   * nonexistent columns items_cost and total_amount.
   */
  if (Number(currentUser.role) === 3) {
    const result = await pool.query(
      `
    SELECT *
    FROM public.fun_mob_get_vendor_customers($1);
    `,
      [cleanUserId],
    );

    return result.rows;
  }

  /*
   * Unsupported role.
   */
  return [];
};

/*
 * ============================================================
 * GET RESELLER BENEFITS
 * ============================================================
 */
const getBenefits = async (userId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_mob_get_reseller_benefits($1);
    `,
    [String(userId).trim()],
  );

  return result.rows;
};

/*
 * ============================================================
 * GET RESELLER PROFILE
 * ============================================================
 */
const getProfile = async (userId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_mob_get_reseller_profile($1);
    `,
    [String(userId).trim()],
  );

  return result.rows[0] || null;
};

module.exports = {
  getCustomers,
  getBenefits,
  getProfile,
};
