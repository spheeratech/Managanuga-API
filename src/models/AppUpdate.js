const pool = require("../../db");
const getActiveAppUpdate = async (platform) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_mob_get_active_app_update($1)`,
    [platform],
  );

  return result.rows[0] || null;
};

module.exports = {
  getActiveAppUpdate,
};
