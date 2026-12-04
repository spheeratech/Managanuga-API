const pool = require("../../db");

// =====================================================
// GET USER DOCUMENT
// =====================================================
const getUserDocument = async (userId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM fun_mob_get_user_document($1::varchar)
    `,
    [userId],
  );

  return result.rows[0];
};

// =====================================================
// CREATE OR UPDATE PROFILE IMAGE
// =====================================================
const createOrUpdateProfileImage = async (
  userId,
  imageBuffer,
  createdBy,
  updatedBy,
) => {
  const result = await pool.query(
    `
    SELECT *
    FROM fun_mob_create_or_update_profile_image(
      $1::varchar,
      $2::bytea,
      $3::varchar,
      $4::varchar
    )
    `,
    [
      userId,
      imageBuffer,
      createdBy,
      updatedBy,
    ],
  );

  return result.rows[0];
};

// =====================================================
// GET PROFILE IMAGE
// =====================================================
const getProfileImage = async (userId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM fun_mob_get_profile_image($1::varchar)
    `,
    [userId],
  );

  return result.rows[0];
};

// =====================================================
// DELETE PROFILE IMAGE
// =====================================================
const deleteProfileImage = async (userId) => {
  const result = await pool.query(
    `
    SELECT *
    FROM fun_mob_delete_profile_image($1::varchar)
    `,
    [userId],
  );

  return result.rows[0];
};

module.exports = {
  getUserDocument,
  createOrUpdateProfileImage,
  getProfileImage,
  deleteProfileImage,
};