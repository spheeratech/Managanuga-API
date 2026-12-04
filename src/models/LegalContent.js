const pool = require("../../db");

const LegalContent = {
  // Get the current legal content
  async get() {
    const result = await pool.query(`
    SELECT *
    FROM public.fun_mob_get_legal_content()
  `);

    return result.rows[0] || null;
  },

  // Update legal content
  async update({
    terms_conditions,
    privacy_policy,
    customer_care,
    refund_cancellation_policy,
    shipping_delivery,
  }) {
    const result = await pool.query(
      `
      SELECT *
      FROM public.fun_mob_update_legal_content(
        $1, $2, $3, $4, $5
      )
      `,
      [
        terms_conditions,
        privacy_policy,
        customer_care,
        refund_cancellation_policy,
        shipping_delivery,
      ],
    );

    return result.rows[0] || null;
  },
};

module.exports = LegalContent;
