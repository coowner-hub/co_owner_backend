
export interface CreateAdminInput {
  name: string;
  email: string;
  phone: string;
  passwordHash: string;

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

  planCode: string;

  paymentStatus: "PENDING" | "SUCCESS";
  paymentMethod:
    | "CASH"
    | "UPI"
    | "BANK_TRANSFER"
    | "CHEQUE"
    | "RAZORPAY"
    | "STRIPE"
    | "OTHER";

  referenceNo?: string;
  taxPercentage?: number;
  taxInclusive: boolean;

  createdById: string;
}
