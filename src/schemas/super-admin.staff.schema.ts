import { z } from "zod";

import { PlatformRole, UserStatus } from "../../generated/prisma/enums.js";
import {
  emptyToUndefined,
  idParamSchema,
  optionalQueryString,
  paginationQuerySchema,
} from "./common.schema.js";

// Same rules as the admin initial password.
const initialPasswordSchema = z
  .string()
  .min(8)
  .max(128)
  .regex(/[A-Z]/, "Password must contain an uppercase letter")
  .regex(/[a-z]/, "Password must contain a lowercase letter")
  .regex(/[0-9]/, "Password must contain a number")
  .regex(/[^A-Za-z0-9]/, "Password must contain a special character");

export const staffIdParamSchema = idParamSchema("staffId");

export const createStaffSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().email().max(255),
  phone: z.string().trim().min(10).max(15).optional(),
  platformRole: z.enum(PlatformRole),
  initialPassword: initialPasswordSchema,
});

export const updateStaffSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    phone: z.string().trim().min(10).max(15).nullable().optional(),
    platformRole: z.enum(PlatformRole).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: "Provide at least one field to update",
  });

export const staffStatusReasonSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

export const staffListQuerySchema = z.intersection(
  z.object({
    search: optionalQueryString(100),
    platformRole: z.preprocess(emptyToUndefined, z.enum(PlatformRole).optional()),
    status: z.preprocess(emptyToUndefined, z.enum(UserStatus).optional()),
  }),
  paginationQuerySchema
);

export type CreateStaffBody = z.infer<typeof createStaffSchema>;
export type UpdateStaffBody = z.infer<typeof updateStaffSchema>;
export type StaffStatusReasonBody = z.infer<typeof staffStatusReasonSchema>;
export type StaffListQuery = z.infer<typeof staffListQuerySchema>;
