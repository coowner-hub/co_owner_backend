import logger from "../config/logger.js";

// Runs work after the response has gone out (webhook processing, notification
// e-mails), in this process. A failing task is retried MAX_ATTEMPTS times.
// Tasks still waiting are lost if the process stops; webhook events are kept
// in the database, so a failed or lost one can be retried from system status.
// (A real queue such as RabbitMQ can replace this later.)

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = [2_000, 10_000];

interface TaskStats {
  started: number;
  succeeded: number;
  retried: number;
  failed: number; // gave up
  running: number;
  lastError: string | null;
  lastFailedAt: string | null;
}

const stats = new Map<string, TaskStats>();

const statsFor = (name: string): TaskStats => {
  let entry = stats.get(name);
  if (!entry) {
    entry = { started: 0, succeeded: 0, retried: 0, failed: 0, running: 0, lastError: null, lastFailedAt: null };
    stats.set(name, entry);
  }
  return entry;
};

export const runInBackground = (name: string, task: () => Promise<void>, attempt = 1): void => {
  const entry = statsFor(name);
  if (attempt === 1) entry.started++;

  setImmediate(() => {
    entry.running++;
    task()
      .then(() => {
        entry.succeeded++;
      })
      .catch((error: unknown) => {
        entry.lastError = error instanceof Error ? error.message : String(error);

        if (attempt >= MAX_ATTEMPTS) {
          entry.failed++;
          entry.lastFailedAt = new Date().toISOString();
          logger.error({ err: error, task: name, attempt }, "Background task failed; giving up");
          return;
        }

        entry.retried++;
        logger.warn({ err: error, task: name, attempt }, "Background task failed; retrying");
        setTimeout(() => runInBackground(name, task, attempt + 1), RETRY_DELAY_MS[attempt - 1]).unref();
      })
      .finally(() => {
        entry.running--;
      });
  });
};

export const backgroundTaskStats = () =>
  [...stats.entries()].map(([name, entry]) => ({ name, ...entry }));
