const { logException } = require("../utils/exceptionLogger.js");
const pool = require("../../db");

const UserLogin = {
  async findByUserId(userId) {
    const result = await pool.query(
      `
    SELECT *
    FROM public.fun_mob_find_by_user_id($1)
    `,
      [userId],
    );

    return result.rows[0];
  },

  async findByMobile(mobile) {
    const result = await pool.query(
      `
    SELECT *
    FROM public.fun_mob_find_by_mobile($1)
    `,
      [mobile],
    );

    return result.rows[0];
  },

  async updateFcmToken(userId, fcmToken) {
    const result = await pool.query(
      `
    SELECT *
    FROM public.fun_mob_update_user_login_fcm_token($1, $2)
    `,
      [fcmToken, userId],
    );

    return result.rows[0];
  },

  async create(mobile, password, createdBy = null) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // Prevent duplicate registrations for the same mobile.
      await client.query(`SELECT public.fun_mob_membership_advisory_lock($1)`, [
        `USER_REGISTRATION:${mobile}`,
      ]);

      // Check whether an active account already exists.
      const activeUserResult = await client.query(
        `
  SELECT id, user_id, username, mobile_no, role, is_active
  FROM public.fun_mob_find_one($1)
  `,
        [mobile],
      );

      if (activeUserResult.rows.length > 0) {
        throw new Error(
          "An active account already exists for this mobile number",
        );
      }

      // Lock user ID generation.
      await client.query(`SELECT public.fun_mob_membership_advisory_lock($1)`, [
        "MGU_USER_ID",
      ]);

      const dateResult = await client.query(`
  SELECT *
  FROM public.fun_mob_create_get_date_code()
`);

      const dateCode = dateResult.rows[0].date_code;
      const prefix = `MGU${dateCode}`;

      const sequenceResult = await client.query(
        `
  SELECT *
  FROM public.fun_mob_create_get_last_sequence($1)
  `,
        [`${prefix}%`],
      );

      const nextSequence = Number(sequenceResult.rows[0].last_sequence) + 1;

      if (nextSequence > 99) {
        throw new Error("Daily user registration limit exceeded");
      }

      const sequence = String(nextSequence).padStart(2, "0");
      const userId = `${prefix}${sequence}`;

      // Find the USER role and its numeric ID.
      const roleResult = await client.query(
        `
  SELECT *
  FROM public.fun_mob_create_get_login_user_role()
  `,
      );

      if (roleResult.rows.length === 0) {
        throw new Error("Active USER role not found in lkp_user_roles");
      }

      const roleId = roleResult.rows[0].id;
      const roleName = roleResult.rows[0].role_name;

      // Store the numeric role ID in the existing role column.
      const loginResult = await client.query(
        `
  SELECT *
  FROM public.fun_mob_create_user_login($1, $2, $3, $4, $5, $6)
  `,
        [userId, mobile, mobile, password, roleId, createdBy],
      );

      const createdLoginUser = loginResult.rows[0];

      if (
        ["CUSTOMER", "USER"].includes(String(roleName).trim().toUpperCase())
      ) {
        await client.query(
          `
    SELECT public.fun_mob_create_user_wallet($1)
    `,
          [createdLoginUser.user_id],
        );
      }

      await client.query("COMMIT");

      return {
        ...createdLoginUser,
        role_name: roleName,
        numeric_user_id: createdLoginUser.id,
      };
    } catch (error) {
      void logException(error);
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },

  async updatePassword(userId, newPassword) {
    const result = await pool.query(
      `
    SELECT *
    FROM public.fun_mob_update_password($1, $2)
    `,
      [newPassword, userId],
    );

    return result.rows[0];
  },

  async updateUsername(userId, username) {
    const result = await pool.query(
      `
    SELECT *
    FROM public.fun_mob_update_username($1, $2)
    `,
      [username, userId],
    );

    return result.rows[0];
  },

  async deactivateAccount(userId) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // Resolve the public MGU user ID.
      const userResult = await client.query(
        `
  SELECT id
  FROM public.fun_mob_membership_resolve_public_user_id($1)
  `,
        [userId],
      );

      if (userResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return null;
      }

      const numericUserId = userResult.rows[0].id;

      // Deactivate active memberships using user_login.id.
      await client.query(
        `
  SELECT public.fun_mob_deactivate_account_memberships($1)
  `,
        [numericUserId],
      );

      // Deactivate the login account.
      const result = await client.query(
        `
  SELECT *
  FROM public.fun_mob_deactivate_account($1)
  `,
        [userId],
      );

      if (result.rows.length === 0) {
        await client.query("ROLLBACK");
        return null;
      }

      await client.query("COMMIT");

      return result.rows[0];
    } catch (error) {
      void logException(error);
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
};

module.exports = UserLogin;
