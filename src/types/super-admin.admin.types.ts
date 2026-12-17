import type { SubscriptionChoice } from "../repositories/subscription.repository.js";

// Subscription fields (startTrial, planCode, billingCycle, payment) come from SubscriptionChoice.
export interface CreateAdminInput extends SubscriptionChoice {
  name: string;
  email: string;
  phone: string;
  passwordHash: string;
  businessType: "SALON" | "SPA" | "NAIL_STUDIO" | "LAUNDRY" | "DRY_CLEANING" | "BARBERSHOP" | "OTHER" ;

  businessName: string;
  gstin?: string;

  branchName: string;
  branchCode: string;
  addressLine: string;
  area?: string;
  city: string;
  state: string;
  pincode: string;
  branchPhone?: string;
  branchGstin?: string;

  taxPercentage?: number;
  taxInclusive: boolean;

  createdById: string;
}
