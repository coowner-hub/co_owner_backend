import logger from "../config/logger.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import {
  closeEndedPaidSubscription,
  expirePastDueSubscription,
  expireTrialSubscription,
  findEndedPaidSubscriptions,
  findExpiredTrials,
  findGraceEndedSubscriptions,
  findLapsedPaidSubscriptions,
  markSubscriptionPastDue,
} from "../repositories/subscription.repository.js";
import { getBillingSettings } from "../repositories/billing-settings.repository.js";
import { recordAudit } from "../services/audit-log.service.js";
import { sendDueReminders } from "../services/billing-reminder.service.js";
import { closeSolvedTickets } from "../services/ticket.service.js";

// Subscription housekeeping, every 15 minutes:
// 1. Ends free trials whose endsAt has passed.
// 2. Closes paid periods that are over and were set to cancel at period end,
//    or that a renewal has already replaced.
// 3. A paid period that ran out with no renewal becomes PAST_DUE: the branch
//    keeps working for BillingSettings.graceDays (0 = expires at once).
// 4. PAST_DUE rows whose grace is over become EXPIRED; the branch INACTIVE.
// 5. Sends the "ends in N days" reminders (e-mail, and WhatsApp when set up).
// 6. Closes support tickets left SOLVED for a few days.
// Runs in-process for now; it is idempotent, so several instances can run it
// at once. Move to the job scheduler when it exists.

const INTERVAL_MS = 15 * 60 * 1000;
const BATCH_SIZE = 200;

let timer: NodeJS.Timeout | null = null;
let running = false;

// Last run, for the system-status page.
interface JobRun {
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  results: Record<string, unknown>;
  failedSteps: string[];
}

let lastRun: JobRun | null = null;
let failedSteps: string[] = [];

export const getJobStatus = () => ({
  enabled: timer !== null,
  intervalMinutes: INTERVAL_MS / 60_000,
  running,
  lastRun,
  nextRunAt: lastRun && timer ? new Date(new Date(lastRun.startedAt).getTime() + INTERVAL_MS).toISOString() : null,
});

const expireEndedTrials = async (now: Date): Promise<number> => {
  let expired = 0;
  const trials = await findExpiredTrials(now, BATCH_SIZE);

  for (const trial of trials) {
    try {
      const changed = await expireTrialSubscription(trial.id, trial.branch.id);

      if (!changed) continue;

      expired++;

      await recordAudit(
        { actorId: null },
        {
          action: AuditAction.TRIAL_EXPIRED,
          entity: AuditEntity.SUBSCRIPTION,
          entityId: trial.id,
          branchId: trial.branch.id,
          adminId: trial.branch.adminId,
          targetLabel: trial.branch.name,
          summary: `${trial.plan.name} trial ended`,
        }
      );
    } catch (error) {
      logger.error({ err: error, subscriptionId: trial.id }, "Failed to expire trial");
    }
  }

  return expired;
};

const closeEndedPaidPeriods = async (now: Date): Promise<number> => {
  let closed = 0;
  const subscriptions = await findEndedPaidSubscriptions(now, BATCH_SIZE);

  for (const subscription of subscriptions) {
    try {
      const changed = await closeEndedPaidSubscription(
        subscription.id,
        subscription.branch.id,
        subscription.cancelAtPeriodEnd,
        now
      );

      if (!changed) continue;

      closed++;

      // A replaced period ending is routine; only a cancellation is audited.
      if (subscription.cancelAtPeriodEnd) {
        await recordAudit(
          { actorId: null },
          {
            action: AuditAction.SUBSCRIPTION_ENDED,
            entity: AuditEntity.SUBSCRIPTION,
            entityId: subscription.id,
            branchId: subscription.branch.id,
            adminId: subscription.branch.adminId,
            targetLabel: subscription.branch.name,
            summary: `${subscription.plan.name} ended (cancelled at period end)`,
          }
        );
      }
    } catch (error) {
      logger.error({ err: error, subscriptionId: subscription.id }, "Failed to close paid period");
    }
  }

  return closed;
};

const markLapsedPeriods = async (now: Date) => {
  let pastDue = 0;
  let expired = 0;
  const { graceDays } = await getBillingSettings();
  const subscriptions = await findLapsedPaidSubscriptions(now, BATCH_SIZE);

  for (const subscription of subscriptions) {
    try {
      const status = await markSubscriptionPastDue(
        subscription.id,
        subscription.branch.id,
        subscription.endsAt,
        graceDays,
        now
      );

      if (!status) continue;
      if (status === "PAST_DUE") pastDue++;
      else expired++;

      await recordAudit(
        { actorId: null },
        {
          action: status === "PAST_DUE" ? AuditAction.SUBSCRIPTION_PAST_DUE : AuditAction.SUBSCRIPTION_EXPIRED,
          entity: AuditEntity.SUBSCRIPTION,
          entityId: subscription.id,
          branchId: subscription.branch.id,
          adminId: subscription.branch.adminId,
          targetLabel: subscription.branch.name,
          summary:
            status === "PAST_DUE"
              ? `${subscription.plan.name} ended unpaid; ${graceDays} grace day(s)`
              : `${subscription.plan.name} ended unpaid; branch inactive`,
        }
      );
    } catch (error) {
      logger.error({ err: error, subscriptionId: subscription.id }, "Failed to mark period past due");
    }
  }

  return { pastDue, expired };
};

const expireEndedGrace = async (now: Date): Promise<number> => {
  let expired = 0;
  const subscriptions = await findGraceEndedSubscriptions(now, BATCH_SIZE);

  for (const subscription of subscriptions) {
    try {
      if (!(await expirePastDueSubscription(subscription.id, subscription.branch.id, now))) continue;

      expired++;

      await recordAudit(
        { actorId: null },
        {
          action: AuditAction.SUBSCRIPTION_EXPIRED,
          entity: AuditEntity.SUBSCRIPTION,
          entityId: subscription.id,
          branchId: subscription.branch.id,
          adminId: subscription.branch.adminId,
          targetLabel: subscription.branch.name,
          summary: `${subscription.plan.name} grace period over; branch inactive`,
        }
      );
    } catch (error) {
      logger.error({ err: error, subscriptionId: subscription.id }, "Failed to expire past-due subscription");
    }
  }

  return expired;
};

// Each step runs even if an earlier one fails.
const step = async <T>(name: string, run: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await run();
  } catch (error) {
    failedSteps.push(name);
    logger.error({ err: error, step: name }, "Subscription job step failed");
    return fallback;
  }
};

export const expireTrials = async (): Promise<number> => {
  if (running) return 0;
  running = true;

  let expired = 0;
  const started = new Date();
  failedSteps = [];
  lastRun = { startedAt: started.toISOString(), finishedAt: null, durationMs: null, results: {}, failedSteps: [] };

  try {
    const now = new Date();
    expired = await step("trials", () => expireEndedTrials(now), 0);
    const closed = await step("closePaid", () => closeEndedPaidPeriods(now), 0);
    const lapsed = await step("pastDue", () => markLapsedPeriods(now), { pastDue: 0, expired: 0 });
    const graceExpired = await step("grace", () => expireEndedGrace(now), 0);
    const reminders = await step("reminders", () => sendDueReminders(new Date()), { sent: 0, failed: 0 });
    const tickets = await step("tickets", () => closeSolvedTickets(new Date()), 0);

    lastRun.results = {
      expiredTrials: expired,
      closedPaidPeriods: closed,
      pastDue: lapsed.pastDue,
      expiredWithoutGrace: lapsed.expired,
      graceExpired,
      remindersSent: reminders.sent,
      remindersFailed: reminders.failed,
      ticketsClosed: tickets,
    };

    if (expired + closed + lapsed.pastDue + lapsed.expired + graceExpired + reminders.sent + reminders.failed > 0) {
      logger.info(
        {
          expiredTrials: expired,
          closedPaidPeriods: closed,
          pastDue: lapsed.pastDue,
          expiredWithoutGrace: lapsed.expired,
          graceExpired,
          remindersSent: reminders.sent,
          remindersFailed: reminders.failed,
        },
        "Subscription job finished"
      );
    }
  } catch (error) {
    logger.error({ err: error }, "Subscription job failed");
  } finally {
    running = false;
    lastRun.finishedAt = new Date().toISOString();
    lastRun.durationMs = Date.now() - started.getTime();
    lastRun.failedSteps = failedSteps;
  }

  return expired;
};

export const startTrialExpiryJob = (): void => {
  if (timer) return;

  void expireTrials();
  timer = setInterval(() => void expireTrials(), INTERVAL_MS);
  timer.unref(); // do not keep the process alive just for this
};

export const stopTrialExpiryJob = (): void => {
  if (timer) clearInterval(timer);
  timer = null;
};
