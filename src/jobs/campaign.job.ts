import logger from "../config/logger.js";
import { CAMPAIGN_SENDER_INTERVAL_MS } from "../constants/campaigns.js";
import { runCampaignSender } from "../services/campaign-sender.service.js";

// Every minute: auto-approves campaigns of tenants on auto-approval whose
// checks pass, and sends paid campaigns whose send time has come (within each
// tenant's daily limit). Campaigns are claimed with a status change, so
// several instances can run it. Runs in-process (RUN_JOBS) like the
// subscription job.

let timer: NodeJS.Timeout | null = null;
let running = false;
let lastRun: { startedAt: string; durationMs: number | null; result: unknown; error: string | null } | null = null;

export const getCampaignJobStatus = () => ({
  enabled: timer !== null,
  intervalSeconds: CAMPAIGN_SENDER_INTERVAL_MS / 1000,
  running,
  lastRun,
});

export const runCampaignJob = async () => {
  if (running) return;
  running = true;
  const started = Date.now();
  lastRun = { startedAt: new Date(started).toISOString(), durationMs: null, result: null, error: null };

  try {
    lastRun.result = await runCampaignSender();
  } catch (error) {
    lastRun.error = (error as Error).message;
    logger.error({ err: error }, "Campaign job failed");
  } finally {
    lastRun.durationMs = Date.now() - started;
    running = false;
  }
};

export const startCampaignJob = (): void => {
  if (timer) return;
  timer = setInterval(() => void runCampaignJob(), CAMPAIGN_SENDER_INTERVAL_MS);
  logger.info("Campaign sender started");
};

export const stopCampaignJob = (): void => {
  if (timer) clearInterval(timer);
  timer = null;
};
