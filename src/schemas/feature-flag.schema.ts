import { z } from "zod";

import {
  idParamSchema,
  optionalQueryBoolean,
  paginationQuerySchema,
} from "./common.schema.js";

const flagKey = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[A-Za-z0-9_]+$/, "Use letters, numbers and underscores only")
  .transform((value) => value.toUpperCase());

const rolloutPercent = z.number().int().min(0).max(100);

export const flagIdParamSchema = idParamSchema("flagId");

export const flagOverrideParamSchema = z.object({
  flagId: z.string().trim().min(1).max(50),
  adminId: z.string().trim().min(1).max(50),
});

export const flagListQuerySchema = z.object({
  includeArchived: optionalQueryBoolean,
});

export const flagHistoryQuerySchema = paginationQuerySchema;

export const evaluateFlagsQuerySchema = z.object({
  branchId: z.string().trim().min(1).max(50),
});

export const createFlagSchema = z.object({
  key: flagKey,
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).nullable().optional(),
  defaultEnabled: z.boolean().default(false),
  rolloutPercent: rolloutPercent.default(100),
});

// The key cannot change: the apps check flags by key.
export const updateFlagSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    defaultEnabled: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "Provide at least one field to update",
  });

// One cell of the matrix. enabled = null clears the cell (falls back to defaultEnabled).
export const flagRuleSchema = z.object({
  scope: z.enum(["PLAN", "INDUSTRY"]),
  targetId: z.string().trim().min(1).max(50), // plan id or industry id
  enabled: z.boolean().nullable(),
});

export const flagRolloutSchema = z.object({
  rolloutPercent,
});

export const flagOverrideSchema = z.object({
  enabled: z.boolean(),
  reason: z.string().trim().max(500).nullable().optional(),
});

export type FlagListQuery = z.infer<typeof flagListQuerySchema>;
export type FlagHistoryQuery = z.infer<typeof flagHistoryQuerySchema>;
export type EvaluateFlagsQuery = z.infer<typeof evaluateFlagsQuerySchema>;
export type CreateFlagBody = z.infer<typeof createFlagSchema>;
export type UpdateFlagBody = z.infer<typeof updateFlagSchema>;
export type FlagRuleBody = z.infer<typeof flagRuleSchema>;
export type FlagRolloutBody = z.infer<typeof flagRolloutSchema>;
export type FlagOverrideBody = z.infer<typeof flagOverrideSchema>;
