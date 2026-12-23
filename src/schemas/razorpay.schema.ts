import { z } from "zod";

import { emptyToUndefined, optionalQueryId, paginationQuerySchema } from "./common.schema.js";

export const AUTOPAY_STATUSES = [
  "CREATED",
  "AUTHENTICATED",
  "ACTIVE",
  "PENDING",
  "HALTED",
  "CANCELLED",
  "COMPLETED",
  "EXPIRED",
] as const;

// The body may be left out: Razorpay then e-mails / texts the link itself.
export const paymentLinkSchema = z
  .object({ notify: z.boolean().default(true) })
  .default({ notify: true });

export const setUpAutopaySchema = z
  .object({
    // Needed only when the branch is on a trial or has no paid plan yet.
    planCode: z.string().trim().toUpperCase().min(1).max(50).optional(),
    billingCycle: z.enum(["MONTHLY", "YEARLY"]).optional(),
  })
  .default({});

export const cancelAutopaySchema = z.object({
  reason: z.string().trim().min(3).max(300),
});

export const autopayListQuerySchema = paginationQuerySchema.extend({
  status: z.preprocess(
    (value) => (typeof value === "string" ? emptyToUndefined(value.trim().toUpperCase()) : value),
    z.enum(AUTOPAY_STATUSES).optional()
  ),
  branchId: optionalQueryId,
  adminId: optionalQueryId,
});

export type PaymentLinkBody = z.infer<typeof paymentLinkSchema>;
export type SetUpAutopayBody = z.infer<typeof setUpAutopaySchema>;
export type CancelAutopayBody = z.infer<typeof cancelAutopaySchema>;
export type AutopayListQuery = z.infer<typeof autopayListQuerySchema>;
