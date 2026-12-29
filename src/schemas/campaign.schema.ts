import { z } from "zod";

import { PaymentMethod } from "../../generated/prisma/enums.js";
import { CAMPAIGN_REJECT_REASON_KEYS } from "../constants/campaigns.js";
import {
  emptyToUndefined,
  idParamSchema,
  optionalQueryDate,
  optionalQueryString,
  paginationQuerySchema,
} from "./common.schema.js";

const upperEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (value) => (typeof value === "string" ? emptyToUndefined(value.trim().toUpperCase()) : value),
    z.enum(values).optional()
  );

const lowerEnum = <T extends readonly [string, ...string[]]>(values: T, fallback?: T[number]) => {
  const base = z.preprocess(
    (value) => (typeof value === "string" ? emptyToUndefined(value.trim().toLowerCase()) : value),
    z.enum(values).optional()
  );
  return fallback ? base.transform((value) => value ?? fallback) : base;
};

const industryQuery = z.preprocess(
  (value) => (typeof value === "string" ? emptyToUndefined(value.trim().replace(/[\s-]+/g, "_").toUpperCase()) : value),
  z.string().regex(/^[A-Z0-9_]{2,40}$/).optional()
);

export const CAMPAIGN_STATUSES = [
  "DRAFT",
  "PENDING_REVIEW",
  "REJECTED",
  "AWAITING_PAYMENT",
  "SCHEDULED",
  "SENDING",
  "SENT",
  "CANCELLED",
  "FAILED",
] as const;
export const CAMPAIGN_AUDIENCES = ["ALL_OPTED_IN", "INACTIVE", "BIRTHDAYS_THIS_WEEK", "FREQUENT", "NEW_CUSTOMERS"] as const;
export const QUALITIES = ["GREEN", "MEDIUM", "LOW"] as const;
export const DATE_RANGES = ["today", "yesterday", "7d", "30d"] as const;

export const campaignIdParamSchema = idParamSchema("campaignId");
export const customerIdParamSchema = idParamSchema("customerId");
export const healthTenantParamSchema = idParamSchema("adminId");

// ---- Tenant app ----

const audienceShape = {
  branchId: z.string().trim().min(1).max(50).nullable().optional(), // null = all branches
  audience: z.enum(CAMPAIGN_AUDIENCES),
  audienceDays: z.number().int().min(1).max(730).nullable().optional(), // INACTIVE, NEW_CUSTOMERS
  audienceMinVisits: z.number().int().min(1).max(500).nullable().optional(), // FREQUENT
};

type AudienceFields = {
  audience?: (typeof CAMPAIGN_AUDIENCES)[number];
  audienceDays?: number | null;
  audienceMinVisits?: number | null;
};

const checkAudience = (body: AudienceFields, ctx: z.RefinementCtx) => {
  if ((body.audience === "INACTIVE" || body.audience === "NEW_CUSTOMERS") && !body.audienceDays) {
    ctx.addIssue({ code: "custom", path: ["audienceDays"], message: "audienceDays is required for this audience" });
  }
  if (body.audience === "FREQUENT" && !body.audienceMinVisits) {
    ctx.addIssue({ code: "custom", path: ["audienceMinVisits"], message: "audienceMinVisits is required for this audience" });
  }
};

const contentShape = {
  name: z.string().trim().min(2).max(80),
  // The text customers get. {name} is replaced with each customer's first name.
  messageText: z.string().trim().min(10).max(900),
  footerText: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? null : value),
    z.string().trim().max(60).nullable().optional()
  ),
  offer: z.string().trim().max(100).nullable().optional(),
  sendAt: z.coerce.date(),
};

export const createCampaignSchema = z.object({ ...contentShape, ...audienceShape }).superRefine(checkAudience);

export const updateCampaignSchema = z
  .object({ ...contentShape, ...audienceShape })
  .partial()
  .superRefine((body, ctx) => {
    if (Object.keys(body).length === 0) ctx.addIssue({ code: "custom", message: "Send at least one field" });
    if (body.audience) checkAudience(body, ctx);
  });

export const estimateCampaignSchema = z.object(audienceShape).superRefine(checkAudience);

export const tenantCampaignListQuerySchema = paginationQuerySchema.extend({
  status: upperEnum(CAMPAIGN_STATUSES),
});

export const payCampaignSchema = z
  .object({ notify: z.boolean().default(true) })
  .default({ notify: true });

export const tenantCancelCampaignSchema = z
  .object({ reason: z.string().trim().max(300).optional() })
  .default({});

export const customerConsentSchema = z.object({ optIn: z.boolean() });

// ---- Super admin: review queue ----

const dateRangeShape = {
  range: lowerEnum(DATE_RANGES, "today"),
  from: optionalQueryDate, // overrides range when given
  to: optionalQueryDate,
};

export const healthOverviewQuerySchema = z.object({ ...dateRangeShape, industry: industryQuery });

export const campaignReviewQuerySchema = paginationQuerySchema.extend({
  status: z.preprocess(
    (value) => (typeof value === "string" ? emptyToUndefined(value.trim().toUpperCase()) : value),
    z.enum([...CAMPAIGN_STATUSES, "ALL"]).optional()
  ), // default PENDING_REVIEW
  search: optionalQueryString(100), // campaign or business name
  industry: industryQuery,
  quality: upperEnum(QUALITIES),
  checks: upperEnum(["ALL_PASSED", "HAS_ISSUES"] as const),
  submitted: lowerEnum([...DATE_RANGES, "all"] as const, "all"),
  adminId: optionalQueryString(50),
  sort: lowerEnum(["oldest", "newest", "most_messages"] as const, "oldest"),
});

export const rejectCampaignSchema = z
  .object({
    reason: z.enum(CAMPAIGN_REJECT_REASON_KEYS),
    note: z.string().trim().max(500).optional(), // shown to the owner
  })
  .refine((body) => body.reason !== "OTHER" || Boolean(body.note), {
    path: ["note"],
    message: "Add a note when the reason is OTHER",
  });

export const approvePassedSchema = z
  .object({ campaignIds: z.array(z.string().trim().min(1).max(50)).min(1).max(100).optional() })
  .default({});

export const markCampaignPaidSchema = z.object({
  method: z.enum(PaymentMethod),
  referenceNo: z.string().trim().max(150).optional(),
});

export const cancelCampaignSchema = z.object({ reason: z.string().trim().min(3).max(300) });

// ---- Super admin: tenant health and costs ----

export const tenantHealthQuerySchema = paginationQuerySchema.extend({
  ...dateRangeShape,
  search: optionalQueryString(100),
  industry: industryQuery,
  quality: upperEnum(QUALITIES),
  marketing: upperEnum(["ACTIVE", "PAUSED"] as const),
  sort: lowerEnum(["most_sent", "most_failed", "worst_quality", "name"] as const, "most_sent"),
});

export const tenantHealthDetailQuerySchema = z.object(dateRangeShape);

export const updateTenantMessagingSchema = z
  .object({
    marketingStatus: z.enum(["ACTIVE", "PAUSED"]).optional(),
    reason: z.string().trim().min(3).max(300).optional(), // required to pause
    dailyLimit: z.number().int().min(0).max(100000).nullable().optional(), // null = platform default
    approvalMode: z.enum(["EVERY_CAMPAIGN", "AUTO_IF_CHECKS_PASS"]).optional(),
  })
  .superRefine((body, ctx) => {
    if (Object.keys(body).filter((key) => key !== "reason").length === 0) {
      ctx.addIssue({ code: "custom", message: "Send at least one field" });
    }
    if (body.marketingStatus === "PAUSED" && !body.reason) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "Say why marketing is paused" });
    }
  });

export const messageOwnerSchema = z.object({
  subject: z.string().trim().min(3).max(150),
  message: z.string().trim().min(5).max(2000),
});

export const costsQuerySchema = paginationQuerySchema.extend({
  ...dateRangeShape,
  search: optionalQueryString(100),
  industry: industryQuery,
  sort: lowerEnum(["highest_cost", "most_messages", "name"] as const, "highest_cost"),
});

export type CreateCampaignBody = z.infer<typeof createCampaignSchema>;
export type UpdateCampaignBody = z.infer<typeof updateCampaignSchema>;
export type EstimateCampaignBody = z.infer<typeof estimateCampaignSchema>;
export type TenantCampaignListQuery = z.infer<typeof tenantCampaignListQuerySchema>;
export type PayCampaignBody = z.infer<typeof payCampaignSchema>;
export type TenantCancelCampaignBody = z.infer<typeof tenantCancelCampaignSchema>;
export type CustomerConsentBody = z.infer<typeof customerConsentSchema>;
export type HealthOverviewQuery = z.infer<typeof healthOverviewQuerySchema>;
export type CampaignReviewQuery = z.infer<typeof campaignReviewQuerySchema>;
export type RejectCampaignBody = z.infer<typeof rejectCampaignSchema>;
export type ApprovePassedBody = z.infer<typeof approvePassedSchema>;
export type MarkCampaignPaidBody = z.infer<typeof markCampaignPaidSchema>;
export type CancelCampaignBody = z.infer<typeof cancelCampaignSchema>;
export type TenantHealthQuery = z.infer<typeof tenantHealthQuerySchema>;
export type TenantHealthDetailQuery = z.infer<typeof tenantHealthDetailQuerySchema>;
export type UpdateTenantMessagingBody = z.infer<typeof updateTenantMessagingSchema>;
export type MessageOwnerBody = z.infer<typeof messageOwnerSchema>;
export type CostsQuery = z.infer<typeof costsQuerySchema>;
