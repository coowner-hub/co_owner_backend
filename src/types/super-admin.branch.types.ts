export interface CreateBranchInput {
  adminId: string;
  createdById: string;

  branchName: string;
  branchCode: string;

  addressLine?: string;
  area?: string;
  city?: string;
  state?: string;
  pincode?: string;

  branchPhone?: string;
  branchGstin?: string |null ;

  planCode: string;

  paymentMethod:
    | "CASH"
    | "UPI"
    | "BANK_TRANSFER"
    | "CHEQUE"
    | "RAZORPAY"
    | "STRIPE"
    | "OTHER";

  paymentStatus: "PENDING" | "SUCCESS";

  referenceNo?: string |null  ;

  taxPercentage?: number;
  taxInclusive: boolean;
}


export type UpdateBranchInput = {
  branchName?: string;
  branchCode?: string;
  addressLine?: string | null;
  area?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  country?: string;
  branchPhone?: string | null;
  email?: string | null;
  branchGstin?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  timezone?: string;
};