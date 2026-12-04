const pool = require("../../db");
const getAppImages = async () => {
  const result = await pool.query(`
    SELECT * FROM public.fun_mob_get_app_images()
  `);

  return result.rows;
};

module.exports = {
  getAppImages,
};
