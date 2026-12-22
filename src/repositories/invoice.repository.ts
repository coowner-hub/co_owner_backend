import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { financialYear, round2, splitChargedTax } from "../utils/billing-tax.js";
import { getBillingSettings } from "./billing-settings.repository.js";

type Tx = Prisma.TransactionClient;

// Payment states that were paid at some point and so carry an invoice.
export const PAID_PAYMENT_STATUSES = ["SUCCESS", "PARTIALLY_REFUNDED", "REFUNDED"] as const;

const paymentForInvoiceInclude = {
  subscription: {
    include: {
      plan: { select: { name: true, code: true } },
      branch: {
        select: {
          id: true,
          name: true,
          code: true,
          gstin: true,
          addressLine: true,
          area: true,
          city: true,
          state: true,
          pincode: true,
          adminId: true,
          admin: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              adminProfile: {
                select: { businessName: true, gstin: true, address: true, city: true, state: true },
              },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.SubscriptionPaymentInclude;

type PaymentForInvoice = Prisma.SubscriptionPaymentGetPayload<{ include: typeof paymentForInvoiceInclude }>;

const joinAddress = (...parts: (string | null | undefined)[]) =>
  parts.filter((part) => part && part.trim() !== "").join(", ") || null;

const cycleLabel = (cycle: string) =>
  cycle === "YEARLY" ? "Yearly" : cycle === "MONTHLY" ? "Monthly" : "Trial";

const createInvoice = async (tx: Tx, payment: PaymentForInvoice) => {
  const settings = await getBillingSettings(tx);

  // Take the next number; the row lock serialises concurrent invoices.
  const counter = await tx.billingSettings.update({
    where: { id: 1 },
    data: { nextInvoiceNumber: { increment: 1 } },
    select: { nextInvoiceNumber: true, invoicePrefix: true },
  });
  const sequence = counter.nextInvoiceNumber - 1;
  const issuedAt = payment.paidAt ?? new Date();
  const invoiceNumber = `${counter.invoicePrefix}/${financialYear(issuedAt)}/${String(sequence).padStart(5, "0")}`;

  const { subscription } = payment;
  const { branch } = subscription;
  const profile = branch.admin.adminProfile;
  const buyerState = branch.state ?? profile?.state ?? null;

  // Payments made before billing have no tax split: the whole amount is taxable.
  const taxable = payment.taxableAmount ?? payment.amount;
  const tax = splitChargedTax(taxable, payment.taxAmount, settings.state, buyerState);
  const subtotal = Prisma.Decimal.max(subscription.pricePaid, taxable);
  const credit = round2(subtotal.sub(taxable));

  const invoice = await tx.invoice.create({
    data: {
      invoiceNumber,
      paymentId: payment.id,
      subscriptionId: subscription.id,
      branchId: branch.id,
      adminId: branch.adminId,
      issuedAt,
      currency: payment.currency,
      seller: {
        legalName: settings.legalName,
        gstin: settings.gstin,
        pan: settings.pan,
        address: joinAddress(settings.addressLine, settings.city, settings.state, settings.pincode),
        state: settings.state,
        email: settings.email,
        phone: settings.phone,
        footer: settings.invoiceFooter,
      },
      buyer: {
        businessName: profile?.businessName ?? branch.admin.name,
        name: branch.admin.name,
        email: branch.admin.email,
        phone: branch.admin.phone,
        gstin: branch.gstin ?? profile?.gstin ?? null,
        branchName: branch.name,
        branchCode: branch.code,
        address: joinAddress(branch.addressLine, branch.area, branch.city, branch.state, branch.pincode),
        state: buyerState,
      },
      lines: [
        {
          description: `${subscription.plan.name} plan (${cycleLabel(subscription.billingCycle)}) - ${branch.name}`,
          sacCode: settings.sacCode,
          periodStart: subscription.startsAt.toISOString(),
          periodEnd: subscription.endsAt.toISOString(),
          amount: subtotal.toFixed(2),
        },
      ],
      subtotal,
      credit,
      taxableAmount: tax.taxable,
      taxType: tax.taxType,
      taxRate: tax.taxRate,
      cgst: tax.cgst,
      sgst: tax.sgst,
      igst: tax.igst,
      total: payment.amount,
    },
  });

  await tx.subscriptionPayment.update({ where: { id: payment.id }, data: { invoiceNumber } });

  return invoice;
};

// Issue invoices for every paid payment of a subscription that has none yet.
// Called after activation, so the invoice shows the final period dates.
export const issueInvoicesForSubscription = async (tx: Tx, subscriptionId: string) => {
  const payments = await tx.subscriptionPayment.findMany({
    where: { subscriptionId, status: "SUCCESS", invoice: null },
    include: paymentForInvoiceInclude,
    orderBy: { createdAt: "asc" },
  });

  const invoices = [];
  for (const payment of payments) invoices.push(await createInvoice(tx, payment));
  return invoices;
};

// Issue the invoice of one paid payment (for payments made before billing).
// invoice is null when the payment already has one (existing) or was never paid.
export const issueInvoiceForPayment = async (paymentId: string) =>
  prisma.$transaction(async (tx) => {
    const payment = await tx.subscriptionPayment.findUnique({
      where: { id: paymentId },
      include: { ...paymentForInvoiceInclude, invoice: { select: { id: true } } },
    });

    if (!payment) return { payment: null, invoice: null, existing: false };
    if (payment.invoice) return { payment, invoice: null, existing: true };
    if (!(PAID_PAYMENT_STATUSES as readonly string[]).includes(payment.status)) {
      return { payment, invoice: null, existing: false };
    }

    return { payment, invoice: await createInvoice(tx, payment), existing: false };
  });

// ---- Reading invoices ----

const invoiceListSelect = {
  id: true,
  invoiceNumber: true,
  issuedAt: true,
  currency: true,
  taxableAmount: true,
  taxType: true,
  cgst: true,
  sgst: true,
  igst: true,
  total: true,
  buyer: true,
  paymentId: true,
  payment: { select: { status: true, method: true, refundedAmount: true } },
  branch: { select: { id: true, name: true, code: true } },
  admin: { select: { id: true, name: true, email: true } },
} satisfies Prisma.InvoiceSelect;

export const findInvoicePage = async (where: Prisma.InvoiceWhereInput, skip: number, take: number) => {
  const [rows, total] = await prisma.$transaction([
    prisma.invoice.findMany({
      where,
      select: invoiceListSelect,
      orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
      skip,
      take,
    }),
    prisma.invoice.count({ where }),
  ]);

  return { rows, total };
};

export const findInvoiceById = (invoiceId: string) =>
  prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: {
      payment: {
        select: {
          id: true,
          status: true,
          method: true,
          referenceNo: true,
          paidAt: true,
          amount: true,
          refundedAmount: true,
          refunds: { orderBy: { refundedAt: "asc" }, select: { id: true, amount: true, refundedAt: true, reason: true } },
        },
      },
      subscription: { select: { id: true, billingCycle: true, changeType: true, startsAt: true, endsAt: true } },
      branch: { select: { id: true, name: true, code: true } },
      admin: { select: { id: true, name: true, email: true } },
    },
  });

export type InvoiceRecord = NonNullable<Awaited<ReturnType<typeof findInvoiceById>>>;
