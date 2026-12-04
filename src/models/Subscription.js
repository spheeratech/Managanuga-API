const pool = require("../../db");

const getPlans = async () => {
  const result = await pool.query(`
    SELECT *
    FROM public.fun_util_get_plans()
  `);

  return result.rows;
};

// Accept membership Terms & Conditions
const acceptTerms = async (userId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_mob_accept_terms($1)
    `,
    [userId],
  );

  if (result.rows.length === 0) {
    throw new Error("Membership record not found");
  }

  return result.rows[0];
};

const getAdminPlans = async () => {
  const result = await pool.query(`
    SELECT *
    FROM public.fun_util_get_admin_plans()
  `);

  return result.rows;
};

// ADMIN: CREATE PLAN
const createPlan = async ({
  plan_name,
  plan_price,
  wallet_bonus = 0,
  monthly_claim = 0,
  discount_percentage = 0,
  monthly_limit_litres = 0,
  validity_months,
  description = "",
  display_order = 1,
}) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_web_create_plan(
      $1,$2,$3,$4,$5,$6,$7,$8,$9
    )
    `,
    [
      plan_name,
      plan_price,
      wallet_bonus,
      monthly_claim,
      discount_percentage,
      monthly_limit_litres,
      validity_months,
      description,
      display_order,
    ],
  );

  return result.rows[0];
};

// =====================================================
// ADMIN: UPDATE SUBSCRIPTION PLAN
// =====================================================

const updatePlan = async (
  planId,
  {
    plan_name,
    plan_price,
    wallet_bonus,
    monthly_claim,
    discount_percentage,
    monthly_limit_litres,
    validity_months,
    description,
    display_order,
  },
) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_web_update_plan(
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10
    )
    `,
    [
      planId,
      plan_name,
      plan_price,
      wallet_bonus,
      monthly_claim,
      discount_percentage,
      monthly_limit_litres,
      validity_months,
      description,
      display_order,
    ],
  );

  if (result.rows.length === 0) {
    throw new Error("Subscription plan not found");
  }

  return result.rows[0];
};

// ADMIN: TOGGLE PLAN STATUS
const togglePlanStatus = async (planId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_web_toggle_plan_status($1)
    `,
    [planId],
  );

  if (result.rows.length === 0) {
    throw new Error("Subscription plan not found");
  }

  return result.rows[0];
};

// ADMIN: DELETE PLAN
const deletePlan = async (planId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_web_delete_plan($1)
    `,
    [planId],
  );

  if (result.rows.length === 0) {
    throw new Error("Subscription plan not found");
  }

  return result.rows[0];
};

// ADMIN: ASSIGN SUBSCRIPTION
const assignSubscription = async (userId, planName) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_web_assign_subscription($1, $2)
    `,
    [planName, userId],
  );

  if (result.rows.length === 0) {
    throw new Error("User not found");
  }

  return result.rows[0];
};

const activatePlan = async (planId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_web_activate_plan($1)
    `,
    [planId],
  );

  if (result.rows.length === 0) {
    throw new Error("Subscription plan not found");
  }

  return result.rows[0];
};

// =====================================================
// ADMIN: DEACTIVATE PLAN
// =====================================================

const deactivatePlan = async (planId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_web_deactivate_plan($1)
    `,
    [planId],
  );

  if (result.rows.length === 0) {
    throw new Error("Subscription plan not found");
  }

  return result.rows[0];
};

module.exports = {
  getPlans,
  getAdminPlans,
  acceptTerms,
  createPlan,
  togglePlanStatus,
  deletePlan,
  assignSubscription,
  activatePlan,
  deactivatePlan,
  updatePlan,
};
