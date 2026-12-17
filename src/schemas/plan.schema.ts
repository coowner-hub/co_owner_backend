import { z } from "zod";

import {
  idParamSchema,
  optionalQueryBoolean,
  paginationQuerySchema,
} from "./common.schema.js";

// Rupees with at most 2 decimal places.
const money = z
  .number()
  .min(0)
  .max(99_999_999.99)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    message: "Amount can have at most 2 decimal places",
  });

// A plan limit. null = unlimited.
const limit = z.number().int().min(0).max(1_000_000_000).nullable();

const planCode = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[A-Za-z0-9_]+$/, "Use letters, numbers and underscores only")
  .transform((value) => value.toUpperCase());

const editablePlanFields = {
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(500).nullable(),
  monthlyPrice: money,
  yearlyPrice: money.nullable(), // null = yearly billing not offered
  maxStaffSeats: limit,
  maxBillsPerMonth: limit,
  maxMessagesPerMonth: limit,
  storageLimitMb: limit,
  highlights: z.array(z.string().trim().min(1).max(120)).max(12),
  features: z.record(z.string().trim().min(1).max(60), z.boolean()),
  isPopular: z.boolean(),
  sortOrder: z.number().int().min(0).max(10_000),
};

export const planIdParamSchema = idParamSchema("planId");

export const createPlanSchema = z.object({
  code: planCode,
  name: editablePlanFields.name,
  description: editablePlanFields.description.optional(),
  monthlyPrice: editablePlanFields.monthlyPrice,
  yearlyPrice: editablePlanFields.yearlyPrice.default(null),
  maxStaffSeats: editablePlanFields.maxStaffSeats.default(null),
  maxBillsPerMonth: editablePlanFields.maxBillsPerMonth.default(null),
  maxMessagesPerMonth: editablePlanFields.maxMessagesPerMonth.default(null),
  storageLimitMb: editablePlanFields.storageLimitMb.default(null),
  highlights: editablePlanFields.highlights.default([]),
  features: editablePlanFields.features.optional(),
  isPopular: editablePlanFields.isPopular.default(false),
  sortOrder: editablePlanFields.sortOrder.default(0),
});

// The code cannot change after creation (it is used to pick plans in requests).
export const updatePlanSchema = z
  .object({
    name: editablePlanFields.name.optional(),
    description: editablePlanFields.description.optional(),
    monthlyPrice: editablePlanFields.monthlyPrice.optional(),
    yearlyPrice: editablePlanFields.yearlyPrice.optional(),
    maxStaffSeats: editablePlanFields.maxStaffSeats.optional(),
    maxBillsPerMonth: editablePlanFields.maxBillsPerMonth.optional(),
    maxMessagesPerMonth: editablePlanFields.maxMessagesPerMonth.optional(),
    storageLimitMb: editablePlanFields.storageLimitMb.optional(),
    highlights: editablePlanFields.highlights.optional(),
    features: editablePlanFields.features.optional(),
    isPopular: editablePlanFields.isPopular.optional(),
    sortOrder: editablePlanFields.sortOrder.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "Provide at least one field to update",
  });

export const planListQuerySchema = z.object({
  includeArchived: optionalQueryBoolean,
});

export const planHistoryQuerySchema = paginationQuerySchema;

export const trialSettingsSchema = z
  .object({
    isEnabled: z.boolean(),
    trialDays: z.number().int().min(1).max(90),
    planId: z.string().trim().min(1).max(50).nullable(),
  })
  .refine((body) => !body.isEnabled || body.planId !== null, {
    message: "Choose a plan to enable the free trial",
    path: ["planId"],
  });

export type CreatePlanBody = z.infer<typeof createPlanSchema>;
export type UpdatePlanBody = z.infer<typeof updatePlanSchema>;
export type PlanListQuery = z.infer<typeof planListQuerySchema>;
export type PlanHistoryQuery = z.infer<typeof planHistoryQuerySchema>;
export type TrialSettingsBody = z.infer<typeof trialSettingsSchema>;
