import { Prisma } from "../../generated/prisma/client.js";
import type { BillingSettings, ReminderKind } from "../../generated/prisma/client.js";
import {
  buildDuesWhere,
  buildPaymentWhere,
  countDues,
  createRefund,
  findDueSubscriptionForBranch,
  findDuesPage,
  findLivePaidPrices,
  findPaymentDetail,
  findPaymentPage,
  findPaymentsForExport,
  findReminderPage,
  sumPaidSince,
  sumPendingPayments,
  sumRefundsSince,
  type DueRow,
  type PaymentRow,
} from "../repositories/billing.repository.js";
import { getBillingSettings, updateBillingSettings } from "../repositories/billing-settings.repository.js";
import {
  findInvoiceById,
  findInvoicePage,
  issueInvoiceForPayment,
} from "../repositories/invoice.repository.js";
import { findBranchSubscriptionState, monthlyEquivalent } from "../repositories/subscription.repository.js";
import prisma from "../config/db.js";
import type {
  BillingPaymentExportQuery,
  BillingPaymentListQuery,
  DueState,
  DuesQuery,
  InvoiceListQuery,
  RefundPaymentBody,
  ReminderListQuery,
  UpdateBillingSettingsBody,
} from "../schemas/billing.schema.js";
import { istMonthStart } from "../utils/billing-tax.js";
import { toCsv } from "../utils/csv.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { getPagination, getPaginationMeta } from "../utils/pagination.js";
import { renderInvoicePdf } from "./invoice-pdf.service.js";
import { renewalAmount, sendManualReminder, type ReminderChannelChoice } from "./billing-reminder.service.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const ZERO = new Prisma.Decimal(0);
const money = (value: Prisma.Decimal | null | undefined) => (value ?? ZERO).toFixed(2);

// ---- Settings ----

const formatSettings = (settings: BillingSettings) => {
  const { nextInvoiceNumber, ...rest } = settings;
  return { ...rest, taxRate: settings.taxRate.toString(), nextInvoiceSequence: nextInvoiceNumber };
};

export const getSettings = async () => formatSettings(await getBillingSettings());

export const updateSettings = async (body: UpdateBillingSettingsBody) => {
  const before = await getBillingSettings();
  const merged = { ...before, ...body };

  // A tax invoice needs the seller's legal name, GSTIN and state.
  if (merged.taxEnabled) {
    const missing = (["legalName", "gstin", "state"] as const).filter((field) => !merged[field]);
    if (missing.length > 0) {
      throw new BadRequestError(`To charge GST, set the seller's ${missing.join(", ")} first`);
    }
  }

  const after = await updateBillingSettings(body as Prisma.BillingSettingsUpdateInput);

  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(body) as (keyof UpdateBillingSettingsBody)[]) {
    const from = before[key]?.toString() ?? null;
    const to = after[key]?.toString() ?? null;
    if (from !== to) changes[key] = { from: before[key] ?? null, to: after[key] ?? null };
  }

  return { settings: formatSettings(after), changes };
};

// ---- Summary (collections screen cards) ----

export const getBillingSummary = async () => {
  const now = new Date();
  const monthStart = istMonthStart(now);
  const where = (state: DueState, days?: number) => buildDuesWhere(state, days, now, {});

  const [collected, refunded, pending, livePrices, dueIn7Days, trialsEndingIn7Days, pastDue, expiredLast30Days] =
    await Promise.all([
      sumPaidSince(monthStart),
      sumRefundsSince(monthStart),
      sumPendingPayments(),
      findLivePaidPrices(now),
      countDues(where("DUE_SOON", 7)),
      countDues(where("TRIAL_ENDING", 7)),
      countDues(where("PAST_DUE")),
      countDues(where("EXPIRED", 30)),
    ]);

  const mrr = livePrices.reduce(
    (sum, row) => sum.add(monthlyEquivalent(row.pricePaid, row.billingCycle)),
    ZERO
  );
  const collectedAmount = collected._sum.amount ?? ZERO;
  const refundedAmount = refunded._sum.amount ?? ZERO;

  return {
    currency: "INR",
    month: { from: monthStart, to: now },
    collected: { count: collected._count, amount: money(collectedAmount), tax: money(collected._sum.taxAmount) },
    refunded: { count: refunded._count, amount: money(refundedAmount) },
    net: money(collectedAmount.sub(refundedAmount)),
    mrr: money(mrr), // monthly recurring revenue, before tax; yearly plans count as price / 12
    arr: money(mrr.mul(12)),
    payingBranches: livePrices.length,
    pendingVerification: { count: pending._count, amount: money(pending._sum.amount) },
    dueIn7Days,
    trialsEndingIn7Days,
    pastDue,
    expiredLast30Days,
  };
};

// ---- Dues ----

const formatDue = (row: DueRow, state: DueState, settings: BillingSettings, now: Date) => {
  const { branch, reminders, plan, scheduledPlan, ...subscription } = row;
  const reference = state === "PAST_DUE" && row.graceEndsAt ? row.graceEndsAt : row.endsAt;

  return {
    state,
    subscription: {
      id: subscription.id,
      status: subscription.status,
      billingCycle: subscription.billingCycle,
      pricePaid: subscription.pricePaid,
      startsAt: subscription.startsAt,
      endsAt: subscription.endsAt,
      graceEndsAt: subscription.graceEndsAt,
      plan: { id: plan.id, code: plan.code, name: plan.name },
      scheduledPlan: scheduledPlan && { id: scheduledPlan.id, code: scheduledPlan.code, name: scheduledPlan.name },
    },
    // Days until endsAt (DUE_SOON, TRIAL_ENDING) or graceEndsAt (PAST_DUE);
    // negative = days since (EXPIRED).
    daysLeft: Math.ceil((reference.getTime() - now.getTime()) / DAY_MS),
    renewal: renewalAmount(row, settings),
    branch: { id: branch.id, name: branch.name, code: branch.code, city: branch.city, status: branch.status },
    tenant: {
      id: branch.admin.id,
      name: branch.admin.name,
      email: branch.admin.email,
      phone: branch.admin.phone,
      status: branch.admin.status,
      businessName: branch.admin.adminProfile?.businessName ?? null,
    },
    lastReminder: reminders[0] ?? null,
  };
};

export const listDues = async (query: DuesQuery) => {
  const now = new Date();
  const { page, limit, skip } = getPagination(query);
  const where = buildDuesWhere(query.state, query.days, now, query);
  const [{ rows, total }, settings] = await Promise.all([
    findDuesPage(where, query.state, skip, limit),
    getBillingSettings(),
  ]);

  return {
    items: rows.map((row) => formatDue(row, query.state, settings, now)),
    meta: getPaginationMeta(total, page, limit),
  };
};

// ---- Payments ----

const formatPayment = (row: PaymentRow) => {
  const { subscription, invoice, ...payment } = row;
  const { branch, ...sub } = subscription;

  return {
    ...payment,
    invoiceId: invoice?.id ?? null,
    netAmount: money(payment.amount.sub(payment.refundedAmount)),
    subscription: sub,
    branch: { id: branch.id, name: branch.name, code: branch.code },
    tenant: {
      id: branch.admin.id,
      name: branch.admin.name,
      email: branch.admin.email,
      businessName: branch.admin.adminProfile?.businessName ?? null,
    },
  };
};

export const listPayments = async (query: BillingPaymentListQuery) => {
  const { page, limit, skip } = getPagination(query);
  const { rows, total } = await findPaymentPage(buildPaymentWhere(query), skip, limit);

  return { items: rows.map(formatPayment), meta: getPaginationMeta(total, page, limit) };
};

export const MAX_PAYMENT_EXPORT_ROWS = 10_000;

export const exportPaymentsCsv = async (query: BillingPaymentExportQuery) => {
  const rows = (await findPaymentsForExport(buildPaymentWhere(query), MAX_PAYMENT_EXPORT_ROWS)).map(formatPayment);

  const csv = toCsv(
    [
      "Created at", "Paid at", "Business", "Owner email", "Branch", "Plan", "Cycle", "Change",
      "Method", "Status", "Reference", "Invoice", "Taxable", "Tax", "Amount", "Refunded", "Net", "Currency",
    ],
    rows.map((row) => [
      row.createdAt, row.paidAt, row.tenant.businessName ?? row.tenant.name, row.tenant.email,
      row.branch.name, row.subscription.plan.name, row.subscription.billingCycle, row.subscription.changeType,
      row.method, row.status, row.referenceNo, row.invoiceNumber,
      row.taxableAmount?.toFixed(2) ?? row.amount.toFixed(2), row.taxAmount.toFixed(2),
      row.amount.toFixed(2), row.refundedAmount.toFixed(2), row.netAmount, row.currency,
    ])
  );

  return { csv, rowCount: rows.length };
};

export const getPayment = async (paymentId: string) => {
  const payment = await findPaymentDetail(paymentId);
  if (!payment) throw new NotFoundError("Payment not found");

  const { invoice, refunds, notes, gateway, gatewayOrderId, gatewayPaymentId, ...row } = payment;

  return {
    ...formatPayment({ ...row, invoice }),
    invoice,
    refunds,
    refundableAmount: ["SUCCESS", "PARTIALLY_REFUNDED"].includes(payment.status)
      ? money(payment.amount.sub(payment.refundedAmount))
      : "0.00",
    notes,
    gateway: gateway && { name: gateway, orderId: gatewayOrderId, paymentId: gatewayPaymentId },
  };
};

export const refundPayment = async (paymentId: string, body: RefundPaymentBody, actorId: string) => {
  const result = await createRefund(
    paymentId,
    {
      amount: body.amount === undefined ? undefined : new Prisma.Decimal(body.amount),
      reason: body.reason,
      method: body.method,
      referenceNo: body.referenceNo,
      refundedAt: body.refundedAt,
    },
    actorId
  );

  switch (result.error) {
    case "NOT_FOUND":
      throw new NotFoundError("Payment not found");
    case "NOT_PAID":
      throw new ConflictError(`Only paid payments can be refunded (this one is ${result.status})`);
    case "TOO_MUCH":
      throw new BadRequestError(`At most ${result.remaining.toFixed(2)} can be refunded on this payment`);
    case "CONFLICT":
      throw new ConflictError("This payment was changed by another request. Reload and try again");
  }

  return {
    refund: result.refund,
    payment: { ...result.payment, refundedAmount: money(result.payment.refundedAmount) },
    fullyRefunded: result.fullyRefunded,
    cancelledSubscriptionId: result.cancelledSubscriptionId,
    branchId: result.branchId,
  };
};

// Invoice a paid payment that has none (made before billing existed).
export const issueInvoice = async (paymentId: string) => {
  const { payment, invoice, existing } = await issueInvoiceForPayment(paymentId);

  if (!payment) throw new NotFoundError("Payment not found");
  if (existing) throw new ConflictError("This payment already has an invoice");
  if (!invoice) throw new ConflictError(`Only paid payments get an invoice (this one is ${payment.status})`);

  return invoice;
};

// ---- Invoices ----

export const listInvoices = async (query: InvoiceListQuery) => {
  const { page, limit, skip } = getPagination(query);
  const and: Prisma.InvoiceWhereInput[] = [];

  if (query.adminId) and.push({ adminId: query.adminId });
  if (query.branchId) and.push({ branchId: query.branchId });
  if (query.from || query.to) {
    and.push({ issuedAt: { ...(query.from && { gte: query.from }), ...(query.to && { lte: query.to }) } });
  }
  if (query.search) {
    const contains = { contains: query.search, mode: "insensitive" as const };
    and.push({
      OR: [
        { invoiceNumber: contains },
        { branch: { name: contains } },
        { admin: { name: contains } },
        { admin: { email: contains } },
        { admin: { adminProfile: { is: { businessName: contains } } } },
      ],
    });
  }

  const { rows, total } = await findInvoicePage({ AND: and }, skip, limit);

  return {
    items: rows.map(({ buyer, cgst, sgst, igst, ...row }) => ({
      ...row,
      tax: money(cgst.add(sgst).add(igst)),
      buyerName: (buyer as { businessName?: string } | null)?.businessName ?? null,
    })),
    meta: getPaginationMeta(total, page, limit),
  };
};

export const getInvoice = async (invoiceId: string) => {
  const invoice = await findInvoiceById(invoiceId);
  if (!invoice) throw new NotFoundError("Invoice not found");
  return invoice;
};

export const getInvoicePdf = async (invoiceId: string) => {
  const invoice = await getInvoice(invoiceId);
  const pdf = await renderInvoicePdf(invoice);
  return { pdf, fileName: `${invoice.invoiceNumber.replace(/[^A-Za-z0-9-]+/g, "_")}.pdf`, invoice };
};

// ---- Reminders ----

export const listReminders = async (query: ReminderListQuery) => {
  const { page, limit, skip } = getPagination(query);
  const { rows, total } = await findReminderPage(query, skip, limit);

  return { items: rows, meta: getPaginationMeta(total, page, limit) };
};

// "Remind" button: picks what to remind about from the branch's state.
export const remindBranch = async (branchId: string, actorId: string, channel: ReminderChannelChoice = "BOTH") => {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, deletedAt: null, admin: { deletedAt: null } },
    select: { id: true, name: true, adminId: true },
  });
  if (!branch) throw new NotFoundError("Branch not found");

  const now = new Date();
  const state = await findBranchSubscriptionState(prisma, branchId, now);

  if (state.upcoming) {
    throw new ConflictError("This branch has already renewed. There is nothing to remind about");
  }

  let target: { id: string; kind: ReminderKind } | null = null;

  if (state.current) {
    if (state.current.cancelAtPeriodEnd) {
      throw new ConflictError("This subscription is set to end at period end. Resume it before reminding");
    }
    target = { id: state.current.id, kind: state.current.billingCycle === "TRIAL" ? "TRIAL_ENDING" : "DUE_SOON" };
  } else if (state.pastDue) {
    target = { id: state.pastDue.id, kind: "PAST_DUE" };
  } else if (state.latest?.status === "EXPIRED") {
    target = { id: state.latest.id, kind: "EXPIRED" };
  }

  if (!target) throw new ConflictError("This branch has no subscription to remind about");

  const row = await findDueSubscriptionForBranch(branchId, target.id);
  if (!row) throw new NotFoundError("Subscription not found");

  const result = await sendManualReminder(target.kind, row, actorId, channel);

  if (result.reminders.length === 0) {
    throw new ConflictError(
      `Nothing was sent: ${result.skipped.map((item) => `${item.channel.toLowerCase()}: ${item.reason}`).join("; ")}`
    );
  }

  return { branch, ...result };
};
