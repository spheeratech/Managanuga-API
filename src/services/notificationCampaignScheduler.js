
const pool = require("../../db");
const { executeCampaign } = require("./notificationCampaignService");

const POLL_INTERVAL_MS = 30 * 1000;
const BATCH_SIZE = 20;

const startNotificationCampaignScheduler = () => {
  let stopped = false;
  let running = false;

  const processDueCampaigns = async () => {
    if (stopped || running) return;

    running = true;

    try {
      const result = await pool.query(
        `
        SELECT id
        FROM public.notification_campaigns
        WHERE status IN ('SCHEDULED', 'ACTIVE')
          AND next_run_at IS NOT NULL
          AND next_run_at <= NOW()
        ORDER BY next_run_at ASC
        LIMIT $1
        `,
        [BATCH_SIZE],
      );

      for (const row of result.rows) {
        if (stopped) break;

        try {
          await executeCampaign(row.id);
        } catch (error) {
          console.error(
            `Notification campaign ${row.id} failed:`,
            error.message,
          );
        }
      }
    } catch (error) {
      console.error("Notification campaign scheduler error:", error);
    } finally {
      running = false;
    }
  };

  // Run once at startup, then poll periodically.
  void processDueCampaigns();

  const timer = setInterval(
    processDueCampaigns,
    POLL_INTERVAL_MS,
  );

  return () => {
    stopped = true;
    clearInterval(timer);
  };
};

module.exports = {
  startNotificationCampaignScheduler,
};
