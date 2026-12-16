import { nullable, z } from "zod";

export const adminIdParamSchema = z.object({
  adminId: z.string().min(1, "Admin ID is required"),
});

export const createBranchSchema = z.object({
  branchName: z.string().trim().min(2).max(100),
  branchCode: z.string().trim().min(2).max(20),

  addressLine: z.string().trim().optional(),
  area: z.string().trim().optional(),
  city: z.string().trim().optional(),
  state: z.string().trim().optional(),
  pincode: z.string().trim().optional(),

  branchPhone: z.string().trim().optional(),
  branchGstin: z.string().trim().nullable().optional(),

  planCode: z.string().trim().min(1),

  paymentMethod: z.enum([
    "CASH",
    "UPI",
    "BANK_TRANSFER",
    "CHEQUE",
    "RAZORPAY",
    "STRIPE",
    "OTHER",
  ]),

  paymentStatus: z.enum(["PENDING", "SUCCESS"]),

  referenceNo: z.string().trim().nullable().optional(),

  taxPercentage: z.number().min(0).max(100).optional(),
  taxInclusive: z.boolean().default(false),
});

export type CreateBranchBody = z.infer<typeof createBranchSchema>;


export const branchIdParamSchema = z.object({
  branchId: z.string().min(1, "Branch ID is required"),
});

export const updateBranchSchema = z.object({
  branchName: z.string().trim().min(2).max(100).optional(),

  branchCode: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .regex(/^[a-zA-Z0-9_-]+$/)
    .transform((value) => value.toUpperCase())
    .optional(),

  addressLine: z.string().trim().min(3).max(255).nullable().optional(),
  area: z.string().trim().max(100).nullable().optional(),
  city: z.string().trim().min(2).max(100).nullable().optional(),
  state: z.string().trim().min(2).max(100).nullable().optional(),
  pincode: z.string().trim().min(4).max(10).nullable().optional(),
  country: z.string().trim().min(2).max(100).optional(),

  branchPhone: z.string().trim().min(10).max(15).nullable().optional(),
  email: z.string().trim().email().nullable().optional(),
  branchGstin: z.string().trim().max(15).nullable().optional(),

  timezone: z.string().trim().max(100).optional(),

  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),

  longitude: z.coerce.number().min(-180).max(180).nullable().optional()
}).refine(
  (data) => Object.values(data).some((value) => value !== undefined),
  {
    message: "At least one field must be provided",
  }
);

export type UpdateBranchBody = z.infer<typeof updateBranchSchema>;