const pool = require("../../db");

// =====================================================
// REGISTER INSTALLATION
// =====================================================
const registerInstallation = async (data) => {
  const result = await pool.query(
    `
    SELECT *
    FROM fun_mob_register_installation(
      $1::uuid,
      $2::boolean,
      $3::varchar,
      $4::varchar,
      $5::varchar,
      $6::varchar,
      $7::varchar,
      $8::varchar,
      $9::varchar,
      $10::text,
      $11::integer
    )
    `,
    [
      data.installation_id,
      Boolean(data.is_app_generated),
      data.mobile_number,
      data.device_id,
      data.device_name,
      data.os_type,
      data.os_version,
      data.app_version,
      data.build_number,
      data.fcm_token,
      data.user_login_id,
    ],
  );

  return result.rows[0] || null;
};

// =====================================================
// UPDATE INSTALLATION
// =====================================================
const updateInstallation = async (
  installationId,
  userLoginId,
  data,
) => {
  const result = await pool.query(
    `
    SELECT *
    FROM fun_mob_update_installation(
      $1::uuid,
      $2::integer,
      $3::varchar,
      $4::varchar,
      $5::varchar,
      $6::varchar,
      $7::varchar,
      $8::text
    )
    `,
    [
      installationId,
      userLoginId,
      data.device_name ?? null,
      data.os_type ?? null,
      data.os_version ?? null,
      data.app_version ?? null,
      data.build_number ?? null,
      data.fcm_token ?? null,
    ],
  );

  return result.rows[0] || null;
};

// =====================================================
// GET INSTALLATIONS BY USER LOGIN ID
// =====================================================
const getInstallationsByUserLoginId = async (userLoginId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM fun_mob_get_installations_by_user_login_id($1::integer)
    `,
    [userLoginId],
  );

  return result.rows;
};

// =====================================================
// GET INSTALLATIONS BY MOBILE
// =====================================================
const getInstallationsByMobile = async (mobileNumber) => {
  const result = await pool.query(
    `
    SELECT *
    FROM fun_mob_get_installations_by_mobile($1::varchar)
    `,
    [mobileNumber],
  );

  return result.rows;
};

// =====================================================
// GET ALL INSTALLATIONS
// =====================================================
const getAllInstallations = async (limit = 100, offset = 0) => {
  const result = await pool.query(
    `
    SELECT *
    FROM fun_mob_get_all_installations($1::integer, $2::integer)
    `,
    [limit, offset],
  );

  return result.rows;
};

// =====================================================
// GET INSTALLATION BY ID
// =====================================================
const getInstallationById = async (id) => {
  const result = await pool.query(
    `
    SELECT *
    FROM fun_mob_get_installation_by_id($1::bigint)
    `,
    [id],
  );

  return result.rows[0] || null;
};

// =====================================================
// UPDATE INSTALLATION STATUS
// =====================================================
const updateInstallationStatus = async (id, status) => {
  const result = await pool.query(
    `
    SELECT *
    FROM fun_mob_update_installation_status(
      $1::bigint,
      $2::varchar
    )
    `,
    [id, status],
  );

  return result.rows[0] || null;
};

module.exports = {
  registerInstallation,
  updateInstallation,
  getInstallationsByUserLoginId,
  getInstallationsByMobile,
  getAllInstallations,
  getInstallationById,
  updateInstallationStatus,
};