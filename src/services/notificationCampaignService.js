
const pool = require("../../db");
const Notification = require("../models/Notification");
const { sendPushNotification } = require("./fcmService");

const CAMPAIGN_LOCK_KEY = "managanuga_notification_campaign:";

const getDateParts = (date, timezone) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  return Object.fromEntries(
    parts.filter((part) => part.type !== "literal").map((part) => [
      part.type,
      Number(part.value),
    ]),
  );
};

const getDateKey = (date, timezone) => {
  const p = getDateParts(date, timezone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
};

const getNextDailyRun = (date, timezone) => {
  const p = getDateParts(date, timezone);

  // Advance one local calendar day, preserving the scheduled local time.
  const target = new Date(
    Date.UTC(p.year, p.month - 1, p.day + 1, p.hour, p.minute, p.second),
  );

  // Convert the target local wall-clock time back to UTC.
  const targetParts = {
    year: target.getUTCFullYear(),
    month: target.getUTCMonth() + 1,
    day: target.getUTCDate(),
    hour: target.getUTCHours(),
    minute: target.getUTCMinutes(),
    second: target.getUTCSeconds(),
  };

  const approximateUtc = target.getTime();
  const formatted = getDateParts(new Date(approximateUtc), timezone);

  const formattedAsUtc = Date.UTC(
    formatted.year,
    formatted.month - 1,
    formatted.day,
    formatted.hour,
    formatted.minute,
    formatted.second,
  );

  const offset = formattedAsUtc - approximateUtc;

  return new Date(
    Date.UTC(
      targetParts.year,
      targetParts.month - 1,
      targetParts.day,
      targetParts.hour,
      targetParts.minute,
      targetParts.second,
    ) - offset,
  );
};

const getAudience = async (campaign) => {
  const result = await pool.query(
    `
    SELECT
      ul.user_id,
      ARRAY_REMOVE(
        ARRAY_AGG(DISTINCT NULLIF(BTRIM(ul.fcm_token), '')),
        NULL
      ) AS fcm_tokens
    FROM public.user_login ul
    INNER JOIN public.lkp_user_roles ur
      ON ur.id = ul.role
    WHERE ul.is_active = 1
      AND ul.deleted_at IS NULL
      AND ul.user_id IS NOT NULL
      AND BTRIM(ul.user_id) <> ''
      AND (
        $1 = 'ALL_ACTIVE'
        OR (
          $1 = 'ROLES'
          AND UPPER(TRIM(ur.role_name)) = ANY($2::text[])
        )
        OR (
          $1 = 'USERS'
          AND ul.user_id = ANY($3::varchar[])
        )
      )
    GROUP BY ul.user_id
    ORDER BY ul.user_id
    `,
    [
      campaign.audience_type,
      campaign.audience_roles || [],
      campaign.audience_user_ids || [],
    ],
  );

  return result.rows;
};

const executeCampaign = async (campaignId, { force = false } = {}) => {
  const client = await pool.connect();
  const lockKey = `${CAMPAIGN_LOCK_KEY}${campaignId}`;
  let lockAcquired = false;

  try {
    const lockResult = await client.query(
      `SELECT pg_try_advisory_lock(hashtext($1)) AS locked`,
      [lockKey],
    );

    lockAcquired = lockResult.rows[0]?.locked === true;

    if (!lockAcquired) {
      return { skipped: true, reason: "Campaign is already being processed" };
    }

    const campaignResult = await client.query(
      `SELECT * FROM public.notification_campaigns WHERE id = $1`,
      [campaignId],
    );

    const campaign = campaignResult.rows[0];

    if (!campaign) {
      throw new Error("Notification campaign not found");
    }

    if (force) {
      if (!["DRAFT", "SCHEDULED"].includes(campaign.status)) {
        throw new Error(
          `Cannot send campaign with status ${campaign.status}`,
        );
      }
    } else {
      if (!["SCHEDULED", "ACTIVE"].includes(campaign.status)) {
        return { skipped: true, reason: "Campaign is not active" };
      }

      if (
        !campaign.next_run_at ||
        new Date(campaign.next_run_at).getTime() > Date.now()
      ) {
        return { skipped: true, reason: "Campaign is not due" };
      }
    }

    const timezone = campaign.timezone || "Asia/Kolkata";
    const runBase = force
      ? new Date()
      : new Date(campaign.next_run_at);

      if (
  campaign.recurrence === "DAILY" &&
  campaign.repeat_until &&
  getDateKey(runBase, timezone) >
    String(campaign.repeat_until).slice(0, 10)
) {
  await client.query(
    `
    UPDATE public.notification_campaigns
    SET status = 'COMPLETED',
        next_run_at = NULL,
        updated_at = NOW()
    WHERE id = $1
    `,
    [campaignId],
  );

  return {
    skipped: true,
    reason: "Campaign repeat end date has passed",
  };
}

    let nextRunAt = null;
    let nextStatus = "COMPLETED";

    if (campaign.recurrence === "DAILY") {
      const nextRun = getNextDailyRun(runBase, timezone);
      const nextRunDate = getDateKey(nextRun, timezone);

      if (
        !campaign.repeat_until ||
        nextRunDate <= String(campaign.repeat_until).slice(0, 10)
      ) {
        nextRunAt = nextRun;
        nextStatus = "ACTIVE";
      }
    }

    // Claim this occurrence before sending so another process cannot
    // dispatch the same scheduled occurrence after a restart.
    await client.query(
      `
      UPDATE public.notification_campaigns
      SET last_run_at = NOW(),
          total_runs = total_runs + 1,
          status = $2,
          next_run_at = $3,
          updated_at = NOW(),
          last_error = NULL
      WHERE id = $1
      `,
      [campaignId, nextStatus, nextRunAt],
    );

    const recipients = await getAudience(campaign);
    const uniqueTokens = new Set();

    for (const recipient of recipients) {
      for (const token of recipient.fcm_tokens || []) {
        if (token) uniqueTokens.add(token);
      }
    }

    let inAppSent = 0;
    let pushSent = 0;
    let pushFailed = 0;
    const errors = [];

    if (campaign.send_in_app) {
      for (const recipient of recipients) {
        try {
          await Notification.createNotification({
            userId: recipient.user_id,
            title: campaign.title,
            message: campaign.message,
            type: campaign.type || "GENERAL",
            referenceId: null,
          });

          inAppSent++;
        } catch (error) {
          errors.push(
            `In-app notification failed for ${recipient.user_id}: ${error.message}`,
          );
        }
      }
    }

    if (campaign.send_push) {
      const pushResults = await Promise.allSettled(
        [...uniqueTokens].map((fcmToken) =>
          sendPushNotification({
            fcmToken,
            title: campaign.title,
            body: campaign.message,
            data: {
              type: campaign.type || "GENERAL",
              campaignId: String(campaign.id),
            },
          }),
        ),
      );

      for (const result of pushResults) {
        if (result.status === "fulfilled") {
          pushSent++;
        } else {
          pushFailed++;
          errors.push(`Push failed: ${result.reason?.message || "Unknown error"}`);
        }
      }
    }

    await client.query(
      `
      UPDATE public.notification_campaigns
      SET total_recipients = total_recipients + $2,
          in_app_sent = in_app_sent + $3,
          push_sent = push_sent + $4,
          push_failed = push_failed + $5,
          last_error = $6,
          updated_at = NOW()
      WHERE id = $1
      `,
      [
        campaignId,
        recipients.length,
        inAppSent,
        pushSent,
        pushFailed,
        errors.length ? errors.join("\n").slice(0, 4000) : null,
      ],
    );

    return {
      success: true,
      campaignId: Number(campaignId),
      recipients: recipients.length,
      inAppSent,
      pushSent,
      pushFailed,
      status: nextStatus,
      nextRunAt,
      errors,
    };
  } catch (error) {
    try {
      await client.query(
        `
        UPDATE public.notification_campaigns
        SET last_error = $2,
            updated_at = NOW()
        WHERE id = $1
        `,
        [campaignId, String(error.message).slice(0, 4000)],
      );
    } catch (_) {
      // Preserve the original error.
    }

    throw error;
  } finally {
    if (lockAcquired) {
      try {
        await client.query(
          `SELECT pg_advisory_unlock(hashtext($1))`,
          [lockKey],
        );
      } catch (error) {
        console.error("Campaign advisory lock release failed:", error.message);
      }
    }

    client.release();
  }
};

module.exports = {
  executeCampaign,
};
