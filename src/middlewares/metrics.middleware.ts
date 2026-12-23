import type { NextFunction, Request, Response } from "express";

// Keeps the duration and status of recent requests in memory, for the
// system-status page (p95 latency, error rate). Per process; resets on restart.

const WINDOW_MS = 15 * 60 * 1000;
const MAX_SAMPLES = 20_000;

interface Sample {
  at: number;
  ms: number;
  status: number;
}

const samples: Sample[] = [];

export const requestMetrics = (req: Request, res: Response, next: NextFunction): void => {
  const started = performance.now();

  res.on("finish", () => {
    // Skip the docs and health checks, which would skew the numbers.
    if (req.originalUrl.startsWith("/api/docs") || req.originalUrl.startsWith("/api/v1/health")) return;

    samples.push({ at: Date.now(), ms: performance.now() - started, status: res.statusCode });
    if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES);
  });

  next();
};

const percentile = (sorted: number[], p: number) =>
  sorted.length === 0 ? null : Math.round(sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]);

export const getRequestMetrics = () => {
  const since = Date.now() - WINDOW_MS;
  const recent = samples.filter((sample) => sample.at >= since);
  const durations = recent.map((sample) => sample.ms).sort((a, b) => a - b);
  const serverErrors = recent.filter((sample) => sample.status >= 500).length;

  return {
    windowMinutes: WINDOW_MS / 60_000,
    requests: recent.length,
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
    p99Ms: percentile(durations, 99),
    serverErrors,
    errorRate: recent.length ? Number(((serverErrors / recent.length) * 100).toFixed(2)) : 0,
  };
};
