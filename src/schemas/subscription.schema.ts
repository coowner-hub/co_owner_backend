import { z } from "zod";

import { PaymentMethod } from "../../generated/prisma/enums.js";

// How a new branch subscription starts. Shared by "create tenant" and "add branch".
//   startTrial = true : free trial; plan and length come from trial settings
//                        (send no planCode or payment fields).
//   startTrial = false: planCode + billingCycle; a paid plan also needs
//                        paymentStatus and paymentMethod (checked in the service,
//                        because a plan may be free).
export const subscriptionChoiceShape = {
  startTrial: z.boolean().default(false),
  planCode: z.string().trim().min(1).max(40).optional(),
  billingCycle: z.enum(["MONTHLY", "YEARLY"]).default("MONTHLY"),
  paymentStatus: z.enum(["PENDING", "SUCCESS"]).optional(),
  paymentMethod: z.enum(PaymentMethod).optional(),
  referenceNo: z.string().trim().max(150).nullable().optional(),
};

type SubscriptionChoiceFields = {
  startTrial: boolean;
  planCode?: string;
  paymentStatus?: string;
  paymentMethod?: string;
};

export const checkSubscriptionChoice = (
  data: SubscriptionChoiceFields,
  ctx: z.RefinementCtx
) => {
  if (data.startTrial) {
    for (const field of ["planCode", "paymentStatus", "paymentMethod"] as const) {
      if (data[field] !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: `Do not send ${field} with startTrial: the trial plan comes from trial settings`,
        });
      }
    }
    return;
  }

  if (!data.planCode) {
    ctx.addIssue({
      code: "custom",
      path: ["planCode"],
      message: "planCode is required unless startTrial is true",
    });
  }
};
