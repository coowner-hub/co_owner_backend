import { z } from "zod";

import { emptyToUndefined, optionalQueryBoolean, optionalQueryString, paginationQuerySchema } from "./common.schema.js";

export const DASHBOARD_RANGES = ["7d", "30d", "90d", "12m"] as const;
export const ONBOARDING_RANGES = ["30d", "90d", "12m", "all"] as const;
export const ONBOARDING_STAGES = ["SIGNED_UP", "LOGGED_IN", "SET_UP", "FIRST_BILL", "ACTIVE"] as const;

const lowerEnum = <T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() !== "" ? value.trim().toLowerCase() : fallback),
    z.enum(values)
  );

const industry = z.preprocess(
  (value) => (typeof value === "string" ? emptyToUndefined(value.trim().toUpperCase().replace(/[\s-]+/g, "_")) : value),
  z.string().max(50).optional()
);

export const dashboardSummaryQuerySchema = z.object({
  range: lowerEnum(DASHBOARD_RANGES, "30d"),
});

export const mrrMovementQuerySchema = z.object({
  months: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(24).default(6)),
});

export const atRiskQuerySchema = paginationQuerySchema.extend({
  reason: z.preprocess(
    (value) => (typeof value === "string" ? emptyToUndefined(value.trim().toUpperCase()) : value),
    z
      .enum(["PAST_DUE", "TRIAL_ENDING", "RECENTLY_EXPIRED", "INACTIVE_OWNER", "AUTOPAY_FAILING", "SUPPORT_ISSUES", "MESSAGE_FAILURES"])
      .optional()
  ),
});

export const onboardingSummaryQuerySchema = z.object({
  range: lowerEnum(ONBOARDING_RANGES, "90d"),
  industry,
});

export const onboardingPipelineQuerySchema = paginationQuerySchema.extend({
  range: lowerEnum(ONBOARDING_RANGES, "90d"),
  industry,
  stage: z.preprocess(
    (value) => (typeof value === "string" ? emptyToUndefined(value.trim().toUpperCase()) : value),
    z.enum(ONBOARDING_STAGES).optional()
  ),
  stuck: optionalQueryBoolean,
  search: optionalQueryString(100),
});

export const nudgeSchema = z
  .object({
    channel: z.enum(["EMAIL", "WHATSAPP", "BOTH"]).default("BOTH"),
    note: z.string().trim().max(500).optional(), // extra line added to the e-mail
    force: z.boolean().default(false), // send even if nudged in the last 24 hours
  })
  .default({ channel: "BOTH", force: false });

export type DashboardRange = (typeof DASHBOARD_RANGES)[number];
export type OnboardingRange = (typeof ONBOARDING_RANGES)[number];
export type OnboardingStage = (typeof ONBOARDING_STAGES)[number];
export type DashboardSummaryQuery = z.infer<typeof dashboardSummaryQuerySchema>;
export type MrrMovementQuery = z.infer<typeof mrrMovementQuerySchema>;
export type AtRiskQuery = z.infer<typeof atRiskQuerySchema>;
export type OnboardingSummaryQuery = z.infer<typeof onboardingSummaryQuerySchema>;
export type OnboardingPipelineQuery = z.infer<typeof onboardingPipelineQuerySchema>;
export type NudgeBody = z.infer<typeof nudgeSchema>;
