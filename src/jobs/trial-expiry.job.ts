import logger from "../config/logger.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import {
  closeEndedPaidSubscription,
  expireTrialSubscription,
  findEndedPaidSubscriptions,
  findExpiredTrials,
} from "../repositories/subscription.repository.js";
import { recordAudit } from "../services/audit-log.service.js";

// Subscription housekeeping, every 15 minutes:
// 1. Ends free trials whose endsAt has passed.
// 2. Closes paid periods that are over and were set to cancel at period end,
//    or that a renewal has already replaced. (A paid period that just ran out
//    with no renewal is left for overdue handling in billing.)
// Runs in-process for now; it is idempotent, so several instances can run it
// at once. Move to the job scheduler when it exists.

const INTERVAL_MS = 15 * 60 * 1000;
const BATCH_SIZE = 200;

let timer: NodeJS.Timeout | null = null;
let running = false;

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

export const expireTrials = async (): Promise<number> => {
  if (running) return 0;
  running = true;

  let expired = 0;

  try {
    const now = new Date();
    expired = await expireEndedTrials(now);
    const closed = await closeEndedPaidPeriods(now);

    if (expired > 0 || closed > 0) {
      logger.info({ expiredTrials: expired, closedPaidPeriods: closed }, "Subscription job finished");
    }
  } catch (error) {
    logger.error({ err: error }, "Subscription job failed");
  } finally {
    running = false;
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
