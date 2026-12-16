
import { z } from "zod";

export const businessTypeSchema = z.enum([
  "SALON",
  "SPA",
  "NAIL_STUDIO",
  "LAUNDRY",
  "DRY_CLEANING",
  "BARBERSHOP",
  "OTHER",
]);

export const getTenantsQuerySchema = z.object({
  businessType: z.preprocess((value) => {
    if (typeof value !== "string") {
      return value;
    }

    const normalized = value.trim().replace(/[\s-]+/g, "_").toUpperCase();

    return normalized === "" ? undefined : normalized;
  }, businessTypeSchema.optional()),
});

export type GetTenantsQuery = z.infer<typeof getTenantsQuerySchema>;

export const createAdminSchema = z.object({
  // Admin user
  name: z.string().trim().min(2).max(100),

  email: z.string()
    .trim()
    .toLowerCase()
    .email()
    .max(255),

  phone: z.string()
    .trim()
    .min(10)
    .max(15),

  initialPassword: z.string()
    .min(8)
    .max(128)
    .regex(/[A-Z]/, "Password must contain an uppercase letter")
    .regex(/[a-z]/, "Password must contain a lowercase letter")
    .regex(/[0-9]/, "Password must contain a number")
    .regex(/[^A-Za-z0-9]/, "Password must contain a special character"),

  businessType: businessTypeSchema,

  // Business profile
  businessName: z.string().trim().min(2).max(150),
  gstin: z.string().trim().max(15).optional(),

  // First branch
  branchName: z.string().trim().min(2).max(100),
  branchCode: z.string()
    .trim()
    .min(2)
    .max(20)
    .regex(/^[A-Za-z0-9_-]+$/)
    .transform((value) => value.toUpperCase()),

  addressLine: z.string().trim().min(3).max(255),
  area: z.string().trim().max(100).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  pincode: z.string().trim().min(4).max(10),

  branchPhone: z.string().trim().min(10).max(15).optional(),
  branchGstin: z.string().trim().max(15).optional(),

  // Plan
  planCode: z.string().trim().min(1),

  // Payment
  paymentStatus: z.enum(["PENDING", "SUCCESS"]),
  paymentMethod: z.enum([
    "CASH",
    "UPI",
    "BANK_TRANSFER",
    "CHEQUE",
    "RAZORPAY",
    "STRIPE",
    "OTHER",
  ]),
  referenceNo: z.string().trim().max(150).optional(),

  // Optional branch tax
  taxPercentage: z.coerce.number().min(0).max(100).optional(),
  taxInclusive: z.boolean().default(false),
});

export type CreateAdminBody = z.infer<typeof createAdminSchema>;


// TODO : edit the admin profile 


export const updateAdminSchema = z
  .object({
    // Admin user details
    name: z.string().trim().min(2).max(100).optional(),

    email: z.string()
      .trim()
      .toLowerCase()
      .email()
      .max(255)
      .optional(),

    phone: z.string()
      .trim()
      .min(10)
      .max(15)
      .nullable()
      .optional(),

    // Business profile
    businessType: businessTypeSchema.optional(),

    businessName: z.string()
      .trim()
      .min(2)
      .max(150)
      .optional(),

    gstin: z.string()
      .trim()
      .max(15)
      .nullable()
      .optional(),

    panNumber: z.string()
      .trim()
      .max(10)
      .nullable()
      .optional(),

    address: z.string()
      .trim()
      .max(255)
      .nullable()
      .optional(),

    city: z.string()
      .trim()
      .min(2)
      .max(100)
      .nullable()
      .optional(),

    state: z.string()
      .trim()
      .min(2)
      .max(100)
      .nullable()
      .optional(),

    notes: z.string()
      .trim()
      .nullable()
      .optional(),
  })
  .refine(
    (data) => Object.values(data).some((value) => value !== undefined),
    {
      message: "At least one field must be provided",
    }
  );

export type UpdateAdminBody = z.infer<typeof updateAdminSchema>;




export const adminStatusReasonSchema = z.object({
  reason: z.string()
    .trim()
    .min(5, "Reason must contain at least 5 characters")
    .max(500, "Reason cannot exceed 500 characters"),
});

export type AdminStatusReasonBody = z.infer<
  typeof adminStatusReasonSchema
>;

export const adminIdParamSchema = z.object({
  adminId: z.string().min(1, "Admin ID is required"),
});
