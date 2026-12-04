const pool = require("../../db");

// 1.  Get all products
const getProducts = async () => {
  const result = await pool.query(
    `SELECT * FROM public.fun_util_get_products()`,
  );

  return result.rows;
};

// 2. Get product by ID
const getProductById = async (id) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_util_get_product_by_id($1)`,
    [id],
  );

  return result.rows[0];
};

// 3. Create product
const createProduct = async (productData) => {
  const allowedFields = [
    "name",
    "price",
    "stock",
    "image",
    "weight",
    "category_id",
    "is_active",
    "discount",
    "gst",
    "volume",
    "description",
    "warehouse",
    "currency",
    "keywords",
    "display_order",
    "created_by",
    "updated_by",
  ];

  const fields = allowedFields.filter(
    (field) => productData[field] !== undefined,
  );

  if (!productData.name) {
    throw new Error("Product name is required");
  }

  const filteredData = Object.fromEntries(
    fields.map((field) => [field, productData[field]]),
  );

  const result = await pool.query(
    `SELECT * FROM public.fun_web_create_product($1)`,
    [JSON.stringify(filteredData)],
  );

  return getProductById(result.rows[0].id);
};

// 4. Update product
const updateProduct = async (id, data) => {
  const allowedFields = [
    "name",
    "price",
    "stock",
    "image",
    "weight",
    "category_id",
    "is_active",
    "discount",
    "gst",
    "volume",
    "description",
    "warehouse",
    "currency",
    "keywords",
    "display_order",
    "updated_by",
  ];

  const fields = Object.keys(data).filter((field) => {
    if (!allowedFields.includes(field) || data[field] === undefined) {
      return false;
    }

    // Preserve an existing image when the request sends null or empty text.
    if (
      field === "image" &&
      (data[field] === null || String(data[field]).trim() === "")
    ) {
      return false;
    }

    return true;
  });

  const filteredData = Object.fromEntries(
    fields.map((field) => [field, data[field]]),
  );

  const result = await pool.query(
    `SELECT * FROM public.fun_web_update_product($1, $2)`,
    [id, JSON.stringify(filteredData)],
  );

  if (result.rows.length === 0) {
    return null;
  }

  return getProductById(id);
};

// 5. Delete product
const deleteProduct = async (id) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_web_delete_product($1)`,
    [id],
  );

  return result.rows[0];
};

module.exports = {
  getProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
};
