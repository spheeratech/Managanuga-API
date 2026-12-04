const pool = require("../../db");

const Package = {
  async getAll({ activeOnly = false } = {}) {
    const result = await pool.query(
      `SELECT * FROM public.fun_web_get_packages($1)`,
      [Boolean(activeOnly)],
    );

    return result.rows;
  },

  async create(data) {
    const result = await pool.query(
      `
    SELECT * FROM public.fun_web_create_package(
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9, $10, $11
    )
    `,
      [
        data.pckg_name,
        data.pckg_type,
        data.capacity_value,
        data.capacity_unit,
        data.pck_weight,
        data.pck_length,
        data.pck_breadth,
        data.pck_height,
        data.max_weight,
        data.gross_pckg_wt,
        data.created_by,
      ],
    );

    return result.rows[0];
  },

  async update(pckgId, data, updatedBy) {
    const result = await pool.query(
      `
    SELECT * FROM public.fun_web_update_package(
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9, $10, $11, $12
    )
    `,
      [
        data.pckg_name,
        data.pckg_type,
        data.capacity_value,
        data.capacity_unit,
        data.pck_weight,
        data.pck_length,
        data.pck_breadth,
        data.pck_height,
        data.max_weight,
        data.gross_pckg_wt,
        updatedBy,
        pckgId,
      ],
    );

    return result.rows[0] || null;
  },

  async updateStatus(pckgId, isActive, updatedBy) {
    const result = await pool.query(
      `
    SELECT * FROM public.fun_web_update_package_status(
      $1, $2, $3
    )
    `,
      [isActive, updatedBy, pckgId],
    );

    return result.rows[0] || null;
  },

  async delete(pckgId) {
    const result = await pool.query(
      `SELECT * FROM public.fun_web_delete_package($1)`,
      [pckgId],
    );

    return result.rows[0] || null;
  },
};
module.exports = Package;
