const pool = require("../../db");

const getVariantsByProductId = async (productId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_util_get_variants_by_product_id($1)
    `,
    [productId],
  );

  return result.rows;
};

module.exports = {
  getVariantsByProductId,
};
