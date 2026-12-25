import { z } from "zod";

import { PaymentMethod } from "../../generated/prisma/enums.js";
import {
  emptyToUndefined,
  idParamSchema,
  optionalQueryDate,
  optionalQueryString,
  paginationQuerySchema,
} from "./common.schema.js";

// ---- Params ----

export const tenantIdParamSchema = idParamSchema("adminId");
export const tenantBranchIdParamSchema = idParamSchema("branchId");

// ---- Tenant list, summary and export ----

const normalizeCode = (value: unknown) =>
  typeof value === "string" && value.trim() !== ""
    ? value.trim().replace(/[\s-]+/g, "_").toUpperCase()
    : undefined;

const optionalEnum = <const T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (value) => (typeof value === "string" ? emptyToUndefined(value.trim().toUpperCase()) : value),
    z.enum(values).optional()
  );

// Subscription state of a tenant, from its branches:
//   PAID            at least one branch on a running paid plan
//   TRIAL           at least one branch in a running trial
//   PENDING_PAYMENT at least one payment waiting for verification
//   PAST_DUE        a branch's paid period ended unpaid and is in its grace days
//   EXPIRED         no branch has a running plan, trial or grace period
export const TENANT_SUBSCRIPTION_STATES = ["PAID", "TRIAL", "PENDING_PAYMENT", "PAST_DUE", "EXPIRED"] as const;

const tenantFilterSchema = z
  .object({
    search: optionalQueryString(100), // name, business name, email or phone
    status: optionalEnum(["ACTIVE", "SUSPENDED"] as const),
    industry: z.preprocess(normalizeCode, z.string().max(40).optional()),
    planCode: z.preprocess(normalizeCode, z.string().max(40).optional()),
    subscription: optionalEnum(TENANT_SUBSCRIPTION_STATES),
    city: optionalQueryString(100),
    createdFrom: optionalQueryDate,
    createdTo: optionalQueryDate,
  })
  .refine((q) => !q.createdFrom || !q.createdTo || q.createdFrom <= q.createdTo, {
    message: "`createdFrom` must be before `createdTo`",
    path: ["createdFrom"],
  });

export const tenantExportQuerySchema = tenantFilterSchema;

export const tenantListQuerySchema = z.intersection(
  tenantFilterSchema,
  paginationQuerySchema.extend({
    sortBy: z.preprocess(
      emptyToUndefined,
      z.enum(["createdAt", "name", "businessName", "lastActiveAt"]).optional()
    ),
    sortOrder: optionalEnum(["ASC", "DESC"] as const),
  })
);

export const tenantCitiesQuerySchema = z.object({
  search: optionalQueryString(100),
});

export type TenantCitiesQuery = z.infer<typeof tenantCitiesQuerySchema>;

// ---- Tenant actions ----

export const tenantStatusSchema = z.object({
  reason: z.string().trim().min(5, "Reason must contain at least 5 characters").max(500),
});

const passwordRules = z
  .string()
  .min(8)
  .max(128)
  .regex(/[A-Z]/, "Password must contain an uppercase letter")
  .regex(/[a-z]/, "Password must contain a lowercase letter")
  .regex(/[0-9]/, "Password must contain a number")
  .regex(/[^A-Za-z0-9]/, "Password must contain a special character");

// Leave temporaryPassword out to have one generated.
export const resetTenantPasswordSchema = z.object({
  temporaryPassword: passwordRules.optional(),
});

export const tenantNoteSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export const tenantPaymentsQuerySchema = paginationQuerySchema.extend({
  status: optionalEnum(["PENDING", "SUCCESS", "FAILED", "REFUNDED", "PARTIALLY_REFUNDED"] as const),
});

export const tenantPageQuerySchema = paginationQuerySchema;

// ---- Branch status ----

export const branchStatusSchema = tenantStatusSchema;

// ---- Branch subscription ----

const paymentFields = {
  paymentStatus: z.enum(["PENDING", "SUCCESS"]).optional(),
  paymentMethod: z.enum(PaymentMethod).optional(),
  referenceNo: z.string().trim().max(150).nullable().optional(),
};

const planCode = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .transform((value) => value.toUpperCase());

const applyAt = z.enum(["NOW", "PERIOD_END"]);

export const planQuoteQuerySchema = z.object({
  planCode: z.preprocess(normalizeCode, z.string().min(1).max(40)),
  billingCycle: z.preprocess(
    (value) => (typeof value === "string" && value.trim() !== "" ? value.trim().toUpperCase() : "MONTHLY"),
    z.enum(["MONTHLY", "YEARLY"])
  ),
  applyAt: optionalEnum(["NOW", "PERIOD_END"] as const),
});

// applyAt left out: upgrades and trial conversions start NOW; downgrades and
// monthly <-> yearly switches wait for PERIOD_END.
export const changePlanSchema = z.object({
  planCode,
  billingCycle: z.enum(["MONTHLY", "YEARLY"]).default("MONTHLY"),
  applyAt: applyAt.optional(),
  ...paymentFields,
});

export const renewSubscriptionSchema = z.object(paymentFields);

export const extendTrialSchema = z.object({
  days: z.number().int().min(1).max(60),
  reason: z.string().trim().min(5).max(500),
});

export const cancelSubscriptionSchema = z.object({
  when: applyAt,
  reason: z.string().trim().min(5).max(500),
});

export type TenantListQuery = z.infer<typeof tenantListQuerySchema>;
export type TenantExportQuery = z.infer<typeof tenantExportQuerySchema>;
export type TenantStatusBody = z.infer<typeof tenantStatusSchema>;
export type ResetTenantPasswordBody = z.infer<typeof resetTenantPasswordSchema>;
export type TenantNoteBody = z.infer<typeof tenantNoteSchema>;
export type TenantPaymentsQuery = z.infer<typeof tenantPaymentsQuerySchema>;
export type TenantPageQuery = z.infer<typeof tenantPageQuerySchema>;
export type PlanQuoteQuery = z.infer<typeof planQuoteQuerySchema>;
export type ChangePlanBody = z.infer<typeof changePlanSchema>;
export type RenewSubscriptionBody = z.infer<typeof renewSubscriptionSchema>;
export type ExtendTrialBody = z.infer<typeof extendTrialSchema>;
export type CancelSubscriptionBody = z.infer<typeof cancelSubscriptionSchema>;
