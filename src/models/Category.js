const { logException } = require("../utils/exceptionLogger.js");
const pool = require("../../db");

// ==========================================
// GET ALL CATEGORIES
// ==========================================
const getCategories = async () => {
  const result = await pool.query(
    `SELECT * FROM public.fun_util_get_categories()`,
  );

  return result.rows;
};

// ==========================================
// GET ACTIVE CATEGORIES
// ==========================================
const getActiveCategories = async () => {
  const result = await pool.query(
    `SELECT * FROM public.fun_util_get_active_categories()`,
  );

  return result.rows;
};

// ==========================================
// GET CATEGORY BY ID
// ==========================================
const getCategoryById = async (id) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_util_get_category_by_id($1)`,
    [id],
  );

  return result.rows[0];
};
// ==========================================
// CREATE CATEGORY
// ==========================================
const createCategory = async (categoryData) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_web_create_category($1, $2, $3)`,
    [
      categoryData.name,
      categoryData.description || "",
      categoryData.is_active ?? 1,
    ],
  );

  return result.rows[0];
};
// ==========================================
// UPDATE CATEGORY
// ==========================================
const updateCategory = async (id, data) => {
  try {
    const result = await pool.query(
      `SELECT * FROM public.fun_web_update_category($1, $2::JSONB)`,
      [id, JSON.stringify(data)],
    );

    return result.rows[0] || null;
  } catch (error) {
    void logException(error);
    throw error;
  }
};

// ==========================================
// DELETE CATEGORY
// ==========================================
const deleteCategory = async (id) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_web_delete_category($1)`,
    [id],
  );

  return result.rows[0];
};

module.exports = {
  getCategories,
  getActiveCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,
};
