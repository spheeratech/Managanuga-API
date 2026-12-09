const pool = require("../../db");
const { executeCampaign } = require("../services/notificationCampaignService");

const parseId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const createCampaign = async (req, res) => {
  try {
    const {
      title,
      message,
      type = "GENERAL",
      // audienceType = "ALL_ACTIVE",
      audienceType,
      audienceRoles = [],
      audienceUserIds = [],
      sendInApp = true,
      sendPush = true,
      scheduledAt = null,
      timezone = "Asia/Kolkata",
      recurrence = "NONE",
      repeatUntil = null,
    } = req.body;

    const cleanTitle = String(title || "").trim();
    const cleanMessage = String(message || "").trim();
    // const cleanAudience = String(audienceType).toUpperCase();
    const cleanAudience = String(audienceType || "")
      .trim()
      .toUpperCase();
    const cleanRecurrence = String(recurrence).toUpperCase();
    const cleanTimezone = String(timezone).trim();

    if (!cleanTitle || !cleanMessage) {
      return res.status(400).json({
        success: false,
        message: "Title and message are required",
      });
    }

    if (cleanTitle.length > 255) {
      return res.status(400).json({
        success: false,
        message: "Title cannot exceed 255 characters",
      });
    }

    if (!sendInApp && !sendPush) {
      return res.status(400).json({
        success: false,
        message: "Enable at least one delivery method",
      });
    }

    if (!["ALL_ACTIVE", "ROLES", "USERS"].includes(cleanAudience)) {
      return res.status(400).json({
        success: false,
        message: "Invalid audience type",
      });
    }

    if (!["NONE", "DAILY"].includes(cleanRecurrence)) {
      return res.status(400).json({
        success: false,
        message: "Invalid recurrence",
      });
    }

    try {
      new Intl.DateTimeFormat("en-US", { timeZone: cleanTimezone });
    } catch (_) {
      return res.status(400).json({
        success: false,
        message: "Invalid timezone",
      });
    }

    const roles = Array.isArray(audienceRoles)
      ? [
          ...new Set(
            audienceRoles
              .map((role) => String(role).trim().toUpperCase())
              .filter(Boolean),
          ),
        ]
      : [];

    const userIds = Array.isArray(audienceUserIds)
      ? [
          ...new Set(
            audienceUserIds.map((id) => String(id).trim()).filter(Boolean),
          ),
        ]
      : [];

    // Resolve MGU IDs and mobile numbers to canonical MGU user IDs.
    if (cleanAudience === "USERS" && userIds.length > 0) {
      //   const resolved = await pool.query(
      //     `
      // SELECT DISTINCT
      //   requested.identifier,
      //   ui.user_id
      // FROM UNNEST($1::text[]) AS requested(identifier)
      // INNER JOIN public.user_info ui
      //   ON (
      //     UPPER(TRIM(ui.user_id)) = UPPER(TRIM(requested.identifier))

      //     OR (
      //       LENGTH(REGEXP_REPLACE(requested.identifier, '[^0-9]', '', 'g'))
      //         IN (10, 12)
      //       AND RIGHT(
      //         REGEXP_REPLACE(COALESCE(ui.mobile, ''), '[^0-9]', '', 'g'),
      //         10
      //       ) = RIGHT(
      //         REGEXP_REPLACE(requested.identifier, '[^0-9]', '', 'g'),
      //         10
      //       )
      //     )

      //     OR EXISTS (
      //       SELECT 1
      //       FROM public.user_login ul
      //       WHERE ul.user_id = ui.user_id
      //         AND LENGTH(
      //           REGEXP_REPLACE(requested.identifier, '[^0-9]', '', 'g')
      //         ) IN (10, 12)
      //         AND RIGHT(
      //           REGEXP_REPLACE(COALESCE(ul.mobile_no, ''), '[^0-9]', '', 'g'),
      //           10
      //         ) = RIGHT(
      //           REGEXP_REPLACE(requested.identifier, '[^0-9]', '', 'g'),
      //           10
      //         )
      //     )
      //   )
      // WHERE ui.is_active = 1
      //   AND ui.user_id IS NOT NULL
      //   AND BTRIM(ui.user_id) <> ''
      // `,
      //     [userIds],
      //   );

      const resolved = await pool.query(
        `
  SELECT DISTINCT
    requested.identifier,
    users.user_id
  FROM UNNEST($1::text[]) AS requested(identifier)
  INNER JOIN (
    SELECT
      ui.user_id,
      ui.mobile AS mobile_number
    FROM public.user_info ui
    WHERE ui.user_id IS NOT NULL

    UNION ALL

    SELECT
      ul.user_id,
      ul.mobile_no AS mobile_number
    FROM public.user_login ul
    WHERE ul.user_id IS NOT NULL
      AND ul.is_active = 1
      AND ul.deleted_at IS NULL
  ) users
    ON (
      UPPER(TRIM(users.user_id)) = UPPER(TRIM(requested.identifier))

      OR (
        LENGTH(REGEXP_REPLACE(requested.identifier, '[^0-9]', '', 'g'))
          IN (10, 12)
        AND RIGHT(
          REGEXP_REPLACE(COALESCE(users.mobile_number, ''), '[^0-9]', '', 'g'),
          10
        ) = RIGHT(
          REGEXP_REPLACE(requested.identifier, '[^0-9]', '', 'g'),
          10
        )
      )
    )
  WHERE users.user_id IS NOT NULL
    AND BTRIM(users.user_id) <> ''
  `,
        [userIds],
      );

      const matchesByInput = new Map();

      for (const row of resolved.rows) {
        const key = row.identifier.trim().toUpperCase();

        if (!matchesByInput.has(key)) {
          matchesByInput.set(key, new Set());
        }

        matchesByInput.get(key).add(row.user_id.trim());
      }

      const unmatched = [];
      const ambiguous = [];
      const resolvedUserIds = new Set();

      for (const identifier of userIds) {
        const matches = matchesByInput.get(identifier.toUpperCase());

        if (!matches || matches.size === 0) {
          unmatched.push(identifier);
        } else if (matches.size > 1) {
          ambiguous.push(identifier);
        } else {
          resolvedUserIds.add([...matches][0]);
        }
      }

      if (unmatched.length || ambiguous.length) {
        return res.status(400).json({
          success: false,
          message: "Some selected recipients could not be resolved.",
          unmatched,
          ambiguous,
        });
      }

      // Store only canonical MGU IDs in notification_campaigns.
      userIds.splice(0, userIds.length, ...resolvedUserIds);
    }

    if (cleanAudience === "ROLES" && roles.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Select at least one audience role",
      });
    }

    if (cleanAudience === "USERS" && userIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Select at least one user",
      });
    }

    if (roles.length) {
      const roleCheck = await pool.query(
        `
        SELECT role_name
        FROM public.lkp_user_roles
        WHERE UPPER(TRIM(role_name)) = ANY($1::text[])
        `,
        [roles],
      );

      const foundRoles = new Set(
        roleCheck.rows.map((row) => row.role_name.toUpperCase()),
      );

      const invalidRoles = roles.filter((role) => !foundRoles.has(role));

      if (invalidRoles.length) {
        return res.status(400).json({
          success: false,
          message: "Unknown audience roles",
          invalidRoles,
        });
      }
    }

    let scheduledDate = null;

    if (scheduledAt !== null && scheduledAt !== "") {
      scheduledDate = new Date(scheduledAt);

      if (Number.isNaN(scheduledDate.getTime())) {
        return res.status(400).json({
          success: false,
          message: "scheduledAt must be a valid date/time",
        });
      }

      if (scheduledDate.getTime() <= Date.now()) {
        return res.status(400).json({
          success: false,
          message: "scheduledAt must be in the future",
        });
      }
    }

    if (
      repeatUntil &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(String(repeatUntil)) ||
        Number.isNaN(Date.parse(`${repeatUntil}T00:00:00Z`)))
    ) {
      return res.status(400).json({
        success: false,
        message: "repeatUntil must use YYYY-MM-DD format",
      });
    }

    if (repeatUntil && cleanRecurrence !== "DAILY") {
      return res.status(400).json({
        success: false,
        message: "repeatUntil is only valid for daily campaigns",
      });
    }

    const status = scheduledDate ? "SCHEDULED" : "DRAFT";

    const result = await pool.query(
      `
      INSERT INTO public.notification_campaigns (
        title,
        message,
        type,
        audience_type,
        audience_roles,
        audience_user_ids,
        send_in_app,
        send_push,
        scheduled_at,
        timezone,
        recurrence,
        repeat_until,
        next_run_at,
        status,
        created_by
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8,
        $9, $10, $11, $12, $9, $13, $14
      )
      RETURNING *
      `,
      [
        cleanTitle,
        cleanMessage,
        String(type || "GENERAL")
          .trim()
          .toUpperCase(),
        cleanAudience,
        roles,
        userIds,
        Boolean(sendInApp),
        Boolean(sendPush),
        scheduledDate,
        cleanTimezone,
        cleanRecurrence,
        repeatUntil || null,
        status,
        String(req.authenticatedUser.id),
      ],
    );

    return res.status(201).json({
      success: true,
      message: "Notification campaign created",
      campaign: result.rows[0],
    });
  } catch (error) {
    console.error("Create notification campaign error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to create notification campaign",
    });
  }
};

const getCampaigns = async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const status = req.query.status
      ? String(req.query.status).toUpperCase()
      : null;

    const result = await pool.query(
      `
      SELECT *
      FROM public.notification_campaigns
      WHERE ($1::varchar IS NULL OR status = $1)
      ORDER BY created_at DESC, id DESC
      LIMIT $2 OFFSET $3
      `,
      [status, limit, offset],
    );

    return res.json({
      success: true,
      campaigns: result.rows,
      limit,
      offset,
    });
  } catch (error) {
    console.error("Get notification campaigns error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve notification campaigns",
    });
  }
};

const getCampaignById = async (req, res) => {
  try {
    const id = parseId(req.params.id);

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Invalid campaign ID",
      });
    }

    const result = await pool.query(
      `SELECT * FROM public.notification_campaigns WHERE id = $1`,
      [id],
    );

    if (!result.rows[0]) {
      return res.status(404).json({
        success: false,
        message: "Campaign not found",
      });
    }

    return res.json({
      success: true,
      campaign: result.rows[0],
    });
  } catch (error) {
    console.error("Get notification campaign error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve campaign",
    });
  }
};

const sendCampaignNow = async (req, res) => {
  try {
    const id = parseId(req.params.id);

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Invalid campaign ID",
      });
    }

    const result = await executeCampaign(id, { force: true });

    if (result.skipped) {
      return res.status(409).json({
        success: false,
        message: result.reason,
      });
    }

    return res.json({
      success: true,
      message: "Campaign execution completed",
      result,
    });
  } catch (error) {
    console.error("Send notification campaign error:", error);

    return res
      .status(error.message === "Notification campaign not found" ? 404 : 400)
      .json({
        success: false,
        message: error.message,
      });
  }
};

const pauseCampaign = async (req, res) => {
  try {
    const id = parseId(req.params.id);

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Invalid campaign ID",
      });
    }

    const result = await pool.query(
      `
      UPDATE public.notification_campaigns
      SET status = 'PAUSED', updated_at = NOW()
      WHERE id = $1
        AND status IN ('SCHEDULED', 'ACTIVE')
      RETURNING *
      `,
      [id],
    );

    if (!result.rows[0]) {
      return res.status(409).json({
        success: false,
        message: "Campaign not found or cannot be paused",
      });
    }

    return res.json({
      success: true,
      message: "Campaign paused",
      campaign: result.rows[0],
    });
  } catch (error) {
    console.error("Pause campaign error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to pause campaign",
    });
  }
};

const resumeCampaign = async (req, res) => {
  try {
    const id = parseId(req.params.id);

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Invalid campaign ID",
      });
    }

    const result = await pool.query(
      `
      UPDATE public.notification_campaigns
      SET status = CASE
            WHEN recurrence = 'DAILY' THEN 'ACTIVE'
            ELSE 'SCHEDULED'
          END,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'PAUSED'
        AND next_run_at IS NOT NULL
      RETURNING *
      `,
      [id],
    );

    if (!result.rows[0]) {
      return res.status(409).json({
        success: false,
        message: "Campaign not found or cannot be resumed",
      });
    }

    return res.json({
      success: true,
      message: "Campaign resumed",
      campaign: result.rows[0],
    });
  } catch (error) {
    console.error("Resume campaign error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to resume campaign",
    });
  }
};

const cancelCampaign = async (req, res) => {
  try {
    const id = parseId(req.params.id);

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Invalid campaign ID",
      });
    }

    const result = await pool.query(
      `
      UPDATE public.notification_campaigns
      SET status = 'CANCELLED',
          next_run_at = NULL,
          updated_at = NOW()
      WHERE id = $1
        AND status IN ('DRAFT', 'SCHEDULED', 'ACTIVE', 'PAUSED')
      RETURNING *
      `,
      [id],
    );

    if (!result.rows[0]) {
      return res.status(409).json({
        success: false,
        message: "Campaign not found or cannot be cancelled",
      });
    }

    return res.json({
      success: true,
      message: "Campaign cancelled",
      campaign: result.rows[0],
    });
  } catch (error) {
    console.error("Cancel campaign error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to cancel campaign",
    });
  }
};

module.exports = {
  createCampaign,
  getCampaigns,
  getCampaignById,
  sendCampaignNow,
  pauseCampaign,
  resumeCampaign,
  cancelCampaign,
};
