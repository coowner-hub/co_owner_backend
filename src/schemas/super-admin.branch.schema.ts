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