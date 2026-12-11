
import { z } from "zod";

export const verifyPaymentSchema = z.object({
  verificationNotes: z
    .string()
    .trim()
    .max(500, "Verification notes cannot exceed 500 characters")
    .optional(),
});

export const rejectPaymentSchema = z.object({
  verificationNotes: z
    .string()
    .trim()
    .min(3, "Please provide a rejection reason")
    .max(500, "Rejection reason cannot exceed 500 characters"),
});

export const paymentIdParamSchema = z.object({
  paymentId: z.string().min(1, "Payment ID is required"),
});
