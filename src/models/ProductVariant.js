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

// 2. Create new product variant
const createVariant = async (productId, data) => {
  const result = await pool.query(
    `
    SELECT *
    FROM public.fun_web_create_product_variant(
      $1::integer,
      $2::varchar,
      $3::numeric,
      $4::integer,
      $5::smallint,
      $6::varchar
    )
    `,
    [
      productId,
      data.size,
      data.price,
      data.stock,
      data.is_active,
      data.created_by,
    ],
  );

  return result.rows[0] || null;
};

module.exports = {
  getVariantsByProductId,
  createVariant,
};
