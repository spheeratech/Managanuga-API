const { logException } = require("../utils/exceptionLogger.js");
const pool = require("../../db");
const { getRoleName } = require("../utils/userRoles");
const validateAvailableVendorHub = async (client, hubid, userId) => {
  try {
    await client.query(
      `SELECT public.fun_web_validate_available_vendor_hub($1, $2)`,
      [hubid || null, userId],
    );
  } catch (error) {
    if (
      error.code === "P0001" &&
      error.message === "Please select a hub for the vendor"
    ) {
      error.statusCode = 400;
    }

    if (
      error.code === "23505" &&
      error.message === "This hub is already assigned to another active vendor"
    ) {
      error.statusCode = 409;
    }

    throw error;
  }
};
const AdminUser = {
  async findByUsername(username) {
    const result = await pool.query(
      `
      SELECT *
      FROM user_login
      WHERE username = $1
      LIMIT 1
      `,
      [username],
    );

    return result.rows[0] || null;
  },

  async findByMobile(mobileNo) {
    const result = await pool.query(
      `
      SELECT *
      FROM user_login
      WHERE mobile_no = $1
      LIMIT 1
      `,
      [mobileNo],
    );

    return result.rows[0] || null;
  },

  async findByEmail(email) {
    const result = await pool.query(
      `
      SELECT *
      FROM user_info
      WHERE email = $1
      LIMIT 1
      `,
      [email],
    );

    return result.rows[0] || null;
  },

  // --------------------------------------------------
  // CREATE USER USING DATABASE FUNCTION
  // --------------------------------------------------
  async createUser(client, loginData, infoData) {
    // 1. Resolve numeric role ID
    const roleResult = await client.query(
      `
    SELECT id
    FROM public.lkp_user_roles
    WHERE UPPER(TRIM(role_name)) = UPPER(TRIM($1))
    LIMIT 1
    `,
      [loginData.role],
    );

    if (roleResult.rows.length === 0) {
      throw new Error(`Role "${loginData.role}" not found in lkp_user_roles`);
    }

    const roleId = Number(roleResult.rows[0].id);

    // 2. Call PostgreSQL function
    const result = await client.query(
      `
    SELECT *
    FROM public.create_admin_user(
      $1, $2, $3, $4, $5,
      $6, $7, $8, $9, $10,
      $11, $12, $13, $14, $15,
      $16, $17, $18, $19, $20,
      $21, $22, $23, $24, $25, $26::VARCHAR
    )
    `,
      [
        loginData.userId, // $1
        loginData.username, // $2
        loginData.mobileNo, // $3
        loginData.password, // $4
        roleId, // $5
        loginData.isActive, // $6
        loginData.createdBy || null, // $7
        loginData.assignedBy || null, // $8
        loginData.relationshipType || null, // $9

        infoData.firstName, // $10
        infoData.lastName || null, // $11
        infoData.email || null, // $12
        infoData.address || null, // $13
        infoData.city || null, // $14
        infoData.state || null, // $15
        infoData.pincode || null, // $16
        infoData.subscription || null, // $17
        infoData.mobile || null, // $18

        infoData.bankAccountNumber || null, // $19
        infoData.ifscCode || null, // $20
        infoData.bankHolderName || null, // $21
        infoData.bankName || null, // $22
        infoData.contactPersonName || null, // $23
        infoData.contactPersonNumber || null, // $24
        infoData.referralBenefit ?? null, // $25
        // ADDED: Only vendor receives selected hub ID
        roleId === 3 ? infoData.hubid || null : null, // $26
      ],
    );

    if (!result.rows.length) {
      throw new Error("User creation function returned no data");
    }

    const createdUser = result.rows[0];

    console.log("========================================");
    console.log("USER CREATED USING DATABASE FUNCTION");
    console.log("Role ID:", roleId);
    console.log("Referral Code:", createdUser.info_data?.referral_code || null);
    console.log("========================================");

    return {
      login: createdUser.login_data,
      info: createdUser.info_data,
    };
  },
  //------------------------------------------------------
  //   GET Users by User ID (all users,vendor & reseller users)
  //----------------------------------------------------------

  async getUsersByUserId(userId, roleId) {
    const result = await pool.query(
      `
      SELECT *
      FROM public.get_users_by_user_id($1, $2)
    `,
      [userId, roleId],
    );

    return result.rows.map((user) => ({
      user_id: user.customer_user_id,
      username: user.customer_name,
      first_name: user.customer_first_name,
      last_name: user.customer_last_name,
      mobile_no: user.customer_mobile,
      email: user.customer_email,
      role: user.customer_role,
      is_active: user.customer_status,
      created_at: user.created_at,
      subscription: user.subscription || null,
      // Existing profile information
      address: user.address ?? null,
      city: user.city ?? null,
      state: user.state ?? null,
      pincode: user.pincode ?? null,
      subscription: user.subscription ?? null,

      bank_account_no: user.bank_account_no ?? null,
      ifsc_code: user.ifsc_code ?? null,
      bank_holder_name: user.bank_holder_name ?? null,
      bank_name: user.bank_name ?? null,

      contact_person_name: user.contact_person_name ?? null,
      contact_person_number: user.contact_person_mobile ?? null,

      referral_benefit: user.referral_benefit ?? null,
      // ADDED: Vendor assigned hub information
      hubid: user.hubid ?? null,
      hub_name: user.hub_name ?? null,
    }));
  },

  async getAdminCustomers() {
    const result = await pool.query(
      `
      SELECT
        ul.user_id,
        ul.created_at AS created_at,
        COALESCE(
          NULLIF(
            TRIM(
              CONCAT_WS(
                ' ',
                NULLIF(TRIM(ui.first_name), ''),
                NULLIF(TRIM(ui.last_name), '')
              )
            ),
            ''
          ),
          ul.username
        ) AS name,
        COALESCE(
          NULLIF(TRIM(ul.mobile_no), ''),
          NULLIF(TRIM(ui.mobile), '')
        ) AS mobile_no,
        CASE WHEN ul.is_active = 1 THEN 'ACTIVE' ELSE 'INACTIVE' END AS status,
        UPPER(TRIM(ur.role_name)) AS role_name
      FROM public.user_login ul
      JOIN public.lkp_user_roles ur
        ON ur.id = ul.role
       AND ur.is_active = 1
      LEFT JOIN LATERAL (
        SELECT first_name, last_name, mobile
        FROM public.user_info
        WHERE user_id = ul.user_id
        ORDER BY id DESC
        LIMIT 1
      ) ui ON TRUE
      WHERE ul.is_active = 1
        AND UPPER(TRIM(ur.role_name)) = ANY($1::text[])
      ORDER BY ul.created_at DESC NULLS LAST, ul.id DESC
      `,
      [["CUSTOMER", "USER"]],
    );

    return result.rows;
  },

  // --------------------------------------------------
  // UPDATE STATUS USING DATABASE FUNCTION
  // --------------------------------------------------
  async updateStatus(userId, isActive) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const result = await client.query(
        `
      SELECT public.fun_web_update_admin_user_status(
        $1::VARCHAR,
        $2::SMALLINT
      ) AS user_data
      `,
        [userId, isActive],
      );

      const user = result.rows[0]?.user_data || null;

      if (!user) {
        await client.query("ROLLBACK");
        return null;
      }

      await client.query("COMMIT");

      return user;
    } catch (error) {
      // Preserve existing vendor hub validation errors
      if (
        error.code === "P0001" &&
        error.message === "Please select a hub for the vendor"
      ) {
        error.statusCode = 400;
      }

      if (
        error.code === "23505" &&
        error.message ===
          "This hub is already assigned to another active vendor"
      ) {
        error.statusCode = 409;
      }

      void logException(error);

      await client.query("ROLLBACK");

      throw error;
    } finally {
      client.release();
    }
  },
  // --------------------------------------------------
  // UPDATE USER USING DATABASE FUNCTION
  // --------------------------------------------------
  async updateUser(client, userId, data) {
    try {
      const result = await client.query(
        `
      SELECT *
      FROM public.fun_web_update_admin_user(
        $1::VARCHAR,
        $2::JSONB
      )
      `,
        [userId, JSON.stringify(data)],
      );

      return result.rows[0] || null;
    } catch (error) {
      // Preserve existing vendor hub validation errors
      if (
        error.code === "P0001" &&
        [
          "Please select a hub for the vendor",
          "Invalid or inactive hub selected",
        ].includes(error.message)
      ) {
        error.statusCode = 400;
      }

      // Preserve duplicate active vendor hub error
      if (
        error.code === "23505" &&
        error.message ===
          "This hub is already assigned to another active vendor"
      ) {
        error.statusCode = 409;
      }

      throw error;
    }
  },

  // --------------------------------------------------
  // DELETE USER USING DATABASE FUNCTION
  // --------------------------------------------------
  async deleteUser(client, userId) {
    const result = await client.query(
      `
    SELECT *
    FROM public.fun_web_delete_admin_user(
      $1::VARCHAR
    )
    `,
      [userId],
    );

    return result.rows[0] || null;
  },
};

module.exports = AdminUser;
