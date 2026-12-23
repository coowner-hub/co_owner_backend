import type { NextFunction, Request, RequestHandler, Response } from "express";

import ApiError from "../utils/errors/api-error.js";
import HttpStatus from "../constants/http-status.js";

// Fixed-window rate limit, counted in memory (per process). Move the counter
// to Redis when the API runs on more than one instance.

const windows = new Map<string, { count: number; resetsAt: number }>();

const hit = (key: string, windowSec: number) => {
  const now = Date.now();
  const entry = windows.get(key);

  if (!entry || entry.resetsAt <= now) {
    windows.set(key, { count: 1, resetsAt: now + windowSec * 1000 });
    if (windows.size > 10_000) {
      for (const [k, v] of windows) if (v.resetsAt <= now) windows.delete(k);
    }
    return { count: 1, resetSec: windowSec };
  }

  entry.count++;
  return { count: entry.count, resetSec: Math.ceil((entry.resetsAt - now) / 1000) };
};

export const rateLimit = (options: {
  name: string;
  windowSec: number;
  max: number;
  key?: (req: Request) => string;
}): RequestHandler => {
  return (req: Request, res: Response, next: NextFunction) => {
    const subject = options.key ? options.key(req) : req.ip ?? "unknown";
    const { count, resetSec } = hit(`${options.name}:${subject}`, options.windowSec);

    res.setHeader("RateLimit-Limit", String(options.max));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, options.max - count)));
    res.setHeader("RateLimit-Reset", String(resetSec));

    if (count > options.max) {
      res.setHeader("Retry-After", String(resetSec));
      next(
        new ApiError({
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `Too many attempts. Try again in ${Math.ceil(resetSec / 60)} minute(s)`,
        })
      );
      return;
    }

    next();
  };
};

const emailKey = (req: Request) =>
  `${req.ip ?? "unknown"}:${typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : ""}`;

// 10 login attempts per 15 minutes for one e-mail from one IP.
export const loginRateLimit = rateLimit({ name: "login", windowSec: 15 * 60, max: 10, key: emailKey });

// 5 reset e-mails per 15 minutes from one IP.
export const passwordResetRateLimit = rateLimit({ name: "forgot", windowSec: 15 * 60, max: 5 });
