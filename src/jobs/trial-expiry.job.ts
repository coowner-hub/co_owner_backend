import logger from "../config/logger.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import {
  expireTrialSubscription,
  findExpiredTrials,
} from "../repositories/subscription.repository.js";
import { recordAudit } from "../services/audit-log.service.js";

// Ends free trials whose endsAt has passed.
// Runs in-process on an interval for now; it is idempotent, so running it on
// several instances at once is safe. Move to the job scheduler when it exists.

const INTERVAL_MS = 15 * 60 * 1000;
const BATCH_SIZE = 200;

let timer: NodeJS.Timeout | null = null;
let running = false;

export const expireTrials = async (): Promise<number> => {
  if (running) return 0;
  running = true;

  let expired = 0;

  try {
    const trials = await findExpiredTrials(new Date(), BATCH_SIZE);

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

    if (expired > 0) {
      logger.info({ expired }, "Expired free trials");
    }
  } catch (error) {
    logger.error({ err: error }, "Trial expiry job failed");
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
