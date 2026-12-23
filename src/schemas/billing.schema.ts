import { z } from "zod";

import { PaymentMethod } from "../../generated/prisma/enums.js";
import {
  emptyToUndefined,
  idParamSchema,
  optionalQueryDate,
  optionalQueryId,
  optionalQueryString,
  paginationQuerySchema,
} from "./common.schema.js";

const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (value) => (typeof value === "string" ? emptyToUndefined(value.trim().toUpperCase()) : value),
    z.enum(values).optional()
  );

// ---- Params ----

export const billingPaymentIdParamSchema = idParamSchema("paymentId");
export const invoiceIdParamSchema = idParamSchema("invoiceId");
export const billingBranchIdParamSchema = idParamSchema("branchId");

// ---- Settings ----

const nullableText = (max: number) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? null : value),
    z.string().trim().max(max).nullable().optional()
  );

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export const updateBillingSettingsSchema = z
  .object({
    graceDays: z.number().int().min(0).max(30).optional(),
    reminderDaysBefore: z
      .array(z.number().int().min(1).max(60))
      .max(5)
      .refine((days) => new Set(days).size === days.length, "Days must not repeat")
      .transform((days) => [...days].sort((a, b) => b - a))
      .optional(),
    remindersEnabled: z.boolean().optional(),

    taxEnabled: z.boolean().optional(),
    taxRate: z.number().min(0).max(28).optional(),
    sacCode: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? null : value),
      z.string().trim().regex(/^[0-9]{4,8}$/, "SAC code must be 4 to 8 digits").nullable().optional()
    ),

    legalName: nullableText(200),
    gstin: z.preprocess(
      (value) => (typeof value === "string" ? (value.trim() === "" ? null : value.trim().toUpperCase()) : value),
      z.string().regex(GSTIN, "Invalid GSTIN").nullable().optional()
    ),
    pan: z.preprocess(
      (value) => (typeof value === "string" ? (value.trim() === "" ? null : value.trim().toUpperCase()) : value),
      z.string().regex(PAN, "Invalid PAN").nullable().optional()
    ),
    addressLine: nullableText(255),
    city: nullableText(100),
    state: nullableText(100),
    pincode: nullableText(10),
    email: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? null : value),
      z.string().trim().toLowerCase().email().max(255).nullable().optional()
    ),
    phone: nullableText(20),
    invoicePrefix: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{1,10}$/, "Use 1 to 10 letters, digits or dashes")
      .optional(),
    invoiceFooter: nullableText(500),
  })
  .refine((body) => Object.keys(body).length > 0, "Send at least one field");

// ---- Collections ----

export const DUE_STATES = ["DUE_SOON", "TRIAL_ENDING", "PAST_DUE", "EXPIRED"] as const;

// DUE_SOON      paid period ends within `days`, not renewed yet
// TRIAL_ENDING  trial ends within `days`, not converted yet
// PAST_DUE      period ended unpaid, branch in its grace days
// EXPIRED       grace over, branch inactive (`days`: expired in the last N days)
export const duesQuerySchema = paginationQuerySchema.extend({
  state: z.preprocess(
    (value) => (typeof value === "string" && value.trim() !== "" ? value.trim().toUpperCase() : "DUE_SOON"),
    z.enum(DUE_STATES)
  ),
  days: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(365).optional()),
  search: optionalQueryString(100),
  adminId: optionalQueryId,
});

// ---- Payments ----

export const PAYMENT_STATUSES = ["PENDING", "SUCCESS", "FAILED", "REFUNDED", "PARTIALLY_REFUNDED"] as const;

const paymentFilters = {
  status: optionalEnum(PAYMENT_STATUSES),
  method: optionalEnum(Object.values(PaymentMethod) as [string, ...string[]]),
  adminId: optionalQueryId,
  branchId: optionalQueryId,
  search: optionalQueryString(100),
  from: optionalQueryDate,
  to: optionalQueryDate,
};

export const billingPaymentListQuerySchema = paginationQuerySchema.extend(paymentFilters);
export const billingPaymentExportQuerySchema = z.object(paymentFilters);

const money = z
  .number()
  .positive()
  .refine((value) => Math.round(value * 100) === value * 100, "At most 2 decimal places");

export const refundPaymentSchema = z.object({
  amount: money.optional(), // leave out to refund what is left
  reason: z.string().trim().min(5).max(500),
  method: z.enum(PaymentMethod),
  referenceNo: z.string().trim().max(150).nullable().optional(),
  refundedAt: z.coerce.date().optional(),
});

// ---- Invoices ----

export const invoiceListQuerySchema = paginationQuerySchema.extend({
  adminId: optionalQueryId,
  branchId: optionalQueryId,
  search: optionalQueryString(100),
  from: optionalQueryDate,
  to: optionalQueryDate,
});

// ---- Reminders ----

export const reminderListQuerySchema = paginationQuerySchema.extend({
  adminId: optionalQueryId,
  branchId: optionalQueryId,
  kind: optionalEnum(DUE_STATES),
  trigger: optionalEnum(["AUTO", "MANUAL"] as const),
  status: optionalEnum(["SENT", "FAILED"] as const),
});

export const sendReminderSchema = z
  .object({
    // BOTH: e-mail, plus WhatsApp when it is set up (skipped otherwise).
    channel: z.enum(["EMAIL", "WHATSAPP", "BOTH"]).default("BOTH"),
  })
  .default({ channel: "BOTH" }); // the body may be left out

export type UpdateBillingSettingsBody = z.infer<typeof updateBillingSettingsSchema>;
export type DuesQuery = z.infer<typeof duesQuerySchema>;
export type DueState = (typeof DUE_STATES)[number];
export type BillingPaymentListQuery = z.infer<typeof billingPaymentListQuerySchema>;
export type BillingPaymentExportQuery = z.infer<typeof billingPaymentExportQuerySchema>;
export type RefundPaymentBody = z.infer<typeof refundPaymentSchema>;
export type InvoiceListQuery = z.infer<typeof invoiceListQuerySchema>;
export type ReminderListQuery = z.infer<typeof reminderListQuerySchema>;
export type SendReminderBody = z.infer<typeof sendReminderSchema>;
