import { Prisma } from "../../generated/prisma/client.js";

// GST on platform subscriptions. Plan prices exclude tax; when tax is enabled
// the rate is added on top. A buyer in the seller's state pays CGST + SGST
// (half the rate each); anyone else pays IGST.

const ZERO = new Prisma.Decimal(0);

export const round2 = (value: Prisma.Decimal) =>
  value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export type TaxType = "CGST_SGST" | "IGST";

export interface TaxSettings {
  taxEnabled: boolean;
  taxRate: Prisma.Decimal;
  state: string | null; // seller's state
}

export interface TaxBreakdown {
  taxable: Prisma.Decimal;
  taxType: TaxType | null;
  taxRate: Prisma.Decimal;
  cgst: Prisma.Decimal;
  sgst: Prisma.Decimal;
  igst: Prisma.Decimal;
  tax: Prisma.Decimal;
  total: Prisma.Decimal;
}

// "Tamil Nadu", "tamil-nadu" and "TAMILNADU" are the same state.
const normalizeState = (state: string | null | undefined) =>
  (state ?? "").toLowerCase().replace(/[^a-z]/g, "");

export const isSameState = (a: string | null | undefined, b: string | null | undefined) => {
  const left = normalizeState(a);
  return left !== "" && left === normalizeState(b);
};

export const noTax = (amount: Prisma.Decimal): TaxBreakdown => {
  const taxable = round2(amount);
  return { taxable, taxType: null, taxRate: ZERO, cgst: ZERO, sgst: ZERO, igst: ZERO, tax: ZERO, total: taxable };
};

export const computeTax = (
  amount: Prisma.Decimal,
  settings: TaxSettings,
  buyerState: string | null | undefined
): TaxBreakdown => {
  const taxable = round2(amount);

  if (!settings.taxEnabled || taxable.lessThanOrEqualTo(0) || settings.taxRate.lessThanOrEqualTo(0)) {
    return noTax(taxable);
  }

  const rate = settings.taxRate;

  if (isSameState(settings.state, buyerState)) {
    const half = round2(taxable.mul(rate).div(200));
    const tax = half.mul(2);
    return { taxable, taxType: "CGST_SGST", taxRate: rate, cgst: half, sgst: half, igst: ZERO, tax, total: taxable.add(tax) };
  }

  const igst = round2(taxable.mul(rate).div(100));
  return { taxable, taxType: "IGST", taxRate: rate, cgst: ZERO, sgst: ZERO, igst, tax: igst, total: taxable.add(igst) };
};

// Split tax that was already charged (payment.taxAmount) for an invoice.
export const splitChargedTax = (
  taxable: Prisma.Decimal,
  tax: Prisma.Decimal,
  sellerState: string | null | undefined,
  buyerState: string | null | undefined
): TaxBreakdown => {
  if (tax.lessThanOrEqualTo(0) || taxable.lessThanOrEqualTo(0)) return noTax(taxable);

  const taxRate = round2(tax.mul(100).div(taxable));

  if (isSameState(sellerState, buyerState)) {
    const cgst = round2(tax.div(2));
    return { taxable, taxType: "CGST_SGST", taxRate, cgst, sgst: tax.sub(cgst), igst: ZERO, tax, total: taxable.add(tax) };
  }

  return { taxable, taxType: "IGST", taxRate, cgst: ZERO, sgst: ZERO, igst: tax, tax, total: taxable.add(tax) };
};

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// Indian financial year (April to March) of a date, e.g. "2026-27".
export const financialYear = (date: Date) => {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
};

// Start of the current calendar month in India, as a UTC instant.
export const istMonthStart = (date: Date) => {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - IST_OFFSET_MS);
};

export const formatIstDate = (date: Date) =>
  date.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
