import os from "node:os";

import prisma from "../config/db.js";
import envConfig from "../config/env.config.js";
import { getJobStatus } from "../jobs/trial-expiry.job.js";
import { getCampaignJobStatus } from "../jobs/campaign.job.js";
import { razorpayConfigured } from "../integrations/razorpay.js";
import { whatsappConfigured } from "../integrations/whatsapp.js";
import { getRequestMetrics } from "../middlewares/metrics.middleware.js";
import { backgroundTaskStats } from "../utils/background-task.js";

// System status for platform staff: database, integrations, background work,
// webhooks, request latency. Numbers kept in memory (latency, background
// tasks) are for this process only and reset on restart.

const HOUR_MS = 60 * 60 * 1000;

const databaseStatus = async () => {
  const started = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { status: "UP" as const, latencyMs: Math.round(performance.now() - started) };
  } catch (error) {
    return { status: "DOWN" as const, latencyMs: null, error: (error as Error).message };
  }
};

const countByStatus = (rows: { status: string; _count: { _all: number } }[]): Record<string, number> =>
  Object.fromEntries(rows.map((row) => [row.status, row._count._all]));

export const getSystemStatus = async () => {
  const now = new Date();
  const since = new Date(now.getTime() - 24 * HOUR_MS);

  const [database, webhooks, failedWebhooks, messageRows, reminderRows, oldestUnprocessed] = await Promise.all([
    databaseStatus(),
    prisma.webhookEvent.groupBy({ by: ["source", "status"], where: { createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.webhookEvent.count({ where: { status: "FAILED" } }),
    prisma.messageLog.groupBy({ by: ["status"], where: { createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.billingReminder.groupBy({ by: ["status"], where: { updatedAt: { gte: since } }, _count: { _all: true } }),
    prisma.webhookEvent.findFirst({ where: { status: "RECEIVED" }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
  ]);

  const messages = countByStatus(messageRows);
  const reminders = countByStatus(reminderRows);

  const webhookSummary: Record<string, Record<string, number>> = {};
  for (const row of webhooks) {
    webhookSummary[row.source] = { ...(webhookSummary[row.source] ?? {}), [row.status]: row._count._all };
  }

  const job = getJobStatus();
  const requests = getRequestMetrics();
  const tasks = backgroundTaskStats();
  const jobLate = job.enabled && job.lastRun && now.getTime() - new Date(job.lastRun.startedAt).getTime() > 2 * job.intervalMinutes * 60_000;

  const issues: string[] = [];
  if (database.status === "DOWN") issues.push("Database is not reachable");
  if (failedWebhooks > 0) issues.push(`${failedWebhooks} webhook event(s) failed and need a retry`);
  if (job.lastRun?.failedSteps.length) issues.push(`Subscription job steps failed: ${job.lastRun.failedSteps.join(", ")}`);
  if (jobLate) issues.push("The subscription job has not run on time");
  if ((messages.FAILED ?? 0) > 0) issues.push(`${messages.FAILED} WhatsApp message(s) failed in the last 24 hours`);
  if ((reminders.FAILED ?? 0) > 0) issues.push(`${reminders.FAILED} billing reminder(s) failed in the last 24 hours`);
  if (requests.errorRate >= 5) issues.push(`${requests.errorRate}% of requests failed with a server error`);

  return {
    status: database.status === "DOWN" ? "DOWN" : issues.length ? "DEGRADED" : "OK",
    checkedAt: now,
    issues,
    database,
    integrations: {
      email: { configured: true, host: envConfig.SMTP_HOST },
      razorpay: { configured: razorpayConfigured(), webhooks: Boolean(envConfig.RAZORPAY_WEBHOOK_SECRET) },
      whatsapp: { configured: whatsappConfigured(), webhooks: Boolean(envConfig.WHATSAPP_APP_SECRET) },
      // Not used yet: background work runs in this process.
      redis: "NOT_USED",
      rabbitmq: "NOT_USED",
    },
    jobs: { subscriptions: { ...job, runsHere: envConfig.RUN_JOBS }, campaigns: getCampaignJobStatus() },
    backgroundTasks: tasks,
    webhooks: {
      last24Hours: webhookSummary,
      failedTotal: failedWebhooks,
      oldestUnprocessedAt: oldestUnprocessed?.createdAt ?? null,
    },
    messages: { last24Hours: messages },
    reminders: { last24Hours: reminders },
    requests,
    process: {
      uptimeSeconds: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      node: process.version,
      environment: envConfig.NODE_ENV,
      host: os.hostname(),
    },
  };
};
