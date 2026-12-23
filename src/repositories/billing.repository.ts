import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import type {
  ReminderChannel,
  ReminderKind,
  ReminderStatus,
  ReminderTrigger,
} from "../../generated/prisma/client.js";
import type { BillingPaymentExportQuery, DueState, ReminderListQuery } from "../schemas/billing.schema.js";
import { PAID_PAYMENT_STATUSES } from "./invoice.repository.js";
import { accessSubscriptionWhere, liveSubscriptionWhere } from "./subscription.repository.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const PAID_CYCLES = { in: ["MONTHLY", "YEARLY"] } satisfies Prisma.EnumBillingCycleFilter;

const activeBranch = {
  deletedAt: null,
  admin: { deletedAt: null },
} satisfies Prisma.BranchWhereInput;

// ---- Dues (collections list) ----

export const buildDuesWhere = (
  state: DueState,
  days: number | undefined,
  now: Date,
  filters: { search?: string; adminId?: string }
): Prisma.SubscriptionWhereInput => {
  const and: Prisma.SubscriptionWhereInput[] = [];
  const within = (d: number) => new Date(now.getTime() + d * DAY_MS);

  switch (state) {
    case "DUE_SOON":
      and.push({
        ...liveSubscriptionWhere(now),
        status: "ACTIVE",
        billingCycle: PAID_CYCLES,
        endsAt: { gt: now, lte: within(days ?? 7) },
        cancelAtPeriodEnd: false,
        branch: { ...activeBranch, subscriptions: { none: { status: "ACTIVE", startsAt: { gt: now } } } },
      });
      break;
    case "TRIAL_ENDING":
      and.push({
        ...liveSubscriptionWhere(now),
        status: "TRIAL",
        endsAt: { gt: now, lte: within(days ?? 7) },
        branch: {
          ...activeBranch,
          subscriptions: { none: { OR: [{ status: "PENDING" }, { status: "ACTIVE", startsAt: { gt: now } }] } },
        },
      });
      break;
    case "PAST_DUE":
      and.push({ status: "PAST_DUE", branch: activeBranch });
      break;
    case "EXPIRED":
      // The last paid row of a branch that has nothing running or waiting.
      and.push({
        status: "EXPIRED",
        billingCycle: PAID_CYCLES,
        ...(days && { endsAt: { gte: new Date(now.getTime() - days * DAY_MS) } }),
        nextSubscriptions: { none: { status: { in: ["ACTIVE", "TRIAL", "PAST_DUE", "EXPIRED", "PENDING"] } } },
        branch: {
          ...activeBranch,
          subscriptions: { none: { OR: [accessSubscriptionWhere(now), { status: "PENDING" }] } },
        },
      });
      break;
  }

  if (filters.adminId) and.push({ branch: { adminId: filters.adminId } });

  if (filters.search) {
    const contains = { contains: filters.search, mode: "insensitive" as const };
    and.push({
      branch: {
        OR: [
          { name: contains },
          { code: contains },
          { admin: { name: contains } },
          { admin: { email: contains } },
          { admin: { adminProfile: { is: { businessName: contains } } } },
        ],
      },
    });
  }

  return { AND: and };
};

const planPriceSelect = {
  id: true,
  code: true,
  name: true,
  currency: true,
  isActive: true,
  monthlyPrice: true,
  yearlyPrice: true,
} satisfies Prisma.PlanSelect;

export const dueRowSelect = {
  id: true,
  status: true,
  billingCycle: true,
  pricePaid: true,
  startsAt: true,
  endsAt: true,
  graceEndsAt: true,
  scheduledBillingCycle: true,
  plan: { select: planPriceSelect },
  scheduledPlan: { select: planPriceSelect },
  branch: {
    select: {
      id: true,
      name: true,
      code: true,
      city: true,
      state: true,
      status: true,
      admin: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          status: true,
          adminProfile: { select: { businessName: true, state: true } },
        },
      },
    },
  },
  reminders: {
    orderBy: { createdAt: "desc" },
    take: 1,
    select: { createdAt: true, kind: true, status: true, trigger: true, daysBefore: true },
  },
} satisfies Prisma.SubscriptionSelect;

export type DueRow = Prisma.SubscriptionGetPayload<{ select: typeof dueRowSelect }>;

const duesOrder = (state: DueState): Prisma.SubscriptionOrderByWithRelationInput[] =>
  state === "PAST_DUE"
    ? [{ graceEndsAt: "asc" }, { id: "asc" }]
    : state === "EXPIRED"
      ? [{ endsAt: "desc" }, { id: "asc" }]
      : [{ endsAt: "asc" }, { id: "asc" }];

export const findDuesPage = async (
  where: Prisma.SubscriptionWhereInput,
  state: DueState,
  skip: number,
  take: number
) => {
  const [rows, total] = await prisma.$transaction([
    prisma.subscription.findMany({ where, select: dueRowSelect, orderBy: duesOrder(state), skip, take }),
    prisma.subscription.count({ where }),
  ]);

  return { rows, total };
};

export const countDues = (where: Prisma.SubscriptionWhereInput) => prisma.subscription.count({ where });

export const findDueSubscriptionForBranch = (branchId: string, subscriptionId: string) =>
  prisma.subscription.findFirst({ where: { id: subscriptionId, branchId }, select: dueRowSelect });

// ---- Summary ----

export const sumPaidSince = (from: Date) =>
  prisma.subscriptionPayment.aggregate({
    where: { status: { in: [...PAID_PAYMENT_STATUSES] }, paidAt: { gte: from } },
    _sum: { amount: true, taxAmount: true },
    _count: true,
  });

export const sumRefundsSince = (from: Date) =>
  prisma.paymentRefund.aggregate({ where: { refundedAt: { gte: from } }, _sum: { amount: true }, _count: true });

export const sumPendingPayments = () =>
  prisma.subscriptionPayment.aggregate({ where: { status: "PENDING" }, _sum: { amount: true }, _count: true });

export const findLivePaidPrices = (now: Date) =>
  prisma.subscription.findMany({
    where: { ...liveSubscriptionWhere(now), status: "ACTIVE", billingCycle: PAID_CYCLES, branch: activeBranch },
    select: { pricePaid: true, billingCycle: true },
  });

// ---- Payments ----

export const buildPaymentWhere = (query: BillingPaymentExportQuery): Prisma.SubscriptionPaymentWhereInput => {
  const and: Prisma.SubscriptionPaymentWhereInput[] = [];

  if (query.status) and.push({ status: query.status as Prisma.EnumPaymentStatusFilter["equals"] });
  if (query.method) and.push({ method: query.method as Prisma.EnumPaymentMethodFilter["equals"] });
  if (query.branchId) and.push({ subscription: { branchId: query.branchId } });
  if (query.adminId) and.push({ subscription: { branch: { adminId: query.adminId } } });

  if (query.from || query.to) {
    and.push({
      createdAt: {
        ...(query.from && { gte: query.from }),
        ...(query.to && { lte: query.to }),
      },
    });
  }

  if (query.search) {
    const contains = { contains: query.search, mode: "insensitive" as const };
    and.push({
      OR: [
        { referenceNo: contains },
        { invoiceNumber: contains },
        { subscription: { branch: { name: contains } } },
        { subscription: { branch: { admin: { name: contains } } } },
        { subscription: { branch: { admin: { email: contains } } } },
        { subscription: { branch: { admin: { adminProfile: { is: { businessName: contains } } } } } },
      ],
    });
  }

  return { AND: and };
};

export const paymentRowSelect = {
  id: true,
  amount: true,
  taxableAmount: true,
  taxAmount: true,
  refundedAmount: true,
  currency: true,
  method: true,
  status: true,
  referenceNo: true,
  invoiceNumber: true,
  paidAt: true,
  verifiedAt: true,
  createdAt: true,
  invoice: { select: { id: true } },
  recordedBy: { select: { id: true, name: true } },
  verifiedBy: { select: { id: true, name: true } },
  subscription: {
    select: {
      id: true,
      status: true,
      billingCycle: true,
      changeType: true,
      startsAt: true,
      endsAt: true,
      plan: { select: { code: true, name: true } },
      branch: {
        select: {
          id: true,
          name: true,
          code: true,
          admin: { select: { id: true, name: true, email: true, adminProfile: { select: { businessName: true } } } },
        },
      },
    },
  },
} satisfies Prisma.SubscriptionPaymentSelect;

export type PaymentRow = Prisma.SubscriptionPaymentGetPayload<{ select: typeof paymentRowSelect }>;

export const findPaymentPage = async (where: Prisma.SubscriptionPaymentWhereInput, skip: number, take: number) => {
  const [rows, total] = await prisma.$transaction([
    prisma.subscriptionPayment.findMany({
      where,
      select: paymentRowSelect,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take,
    }),
    prisma.subscriptionPayment.count({ where }),
  ]);

  return { rows, total };
};

export const findPaymentsForExport = (where: Prisma.SubscriptionPaymentWhereInput, take: number) =>
  prisma.subscriptionPayment.findMany({
    where,
    select: paymentRowSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
  });

export const findPaymentDetail = (paymentId: string) =>
  prisma.subscriptionPayment.findUnique({
    where: { id: paymentId },
    select: {
      ...paymentRowSelect,
      notes: true,
      gateway: true,
      gatewayOrderId: true,
      gatewayPaymentId: true,
      invoice: { select: { id: true, invoiceNumber: true, issuedAt: true, total: true } },
      refunds: {
        orderBy: { refundedAt: "asc" },
        select: {
          id: true,
          amount: true,
          reason: true,
          method: true,
          referenceNo: true,
          refundedAt: true,
          createdAt: true,
          createdBy: { select: { id: true, name: true } },
        },
      },
    },
  });

// ---- Refunds ----

export interface RefundInput {
  amount?: Prisma.Decimal;
  reason: string;
  method: Prisma.PaymentRefundCreateInput["method"];
  referenceNo?: string | null;
  refundedAt?: Date;
}

export type RefundResult =
  | { error: "NOT_FOUND" }
  | { error: "NOT_PAID"; status: string }
  | { error: "TOO_MUCH"; remaining: Prisma.Decimal }
  | { error: "CONFLICT" }
  | {
      error: null;
      refund: Prisma.PaymentRefundGetPayload<object>;
      payment: { id: string; status: string; amount: Prisma.Decimal; refundedAmount: Prisma.Decimal };
      fullyRefunded: boolean;
      cancelledSubscriptionId: string | null;
      branchId: string;
    };

// Record a refund. A full refund also ends the subscription it paid for, if
// that subscription is still running, waiting or in grace.
export const createRefund = (paymentId: string, input: RefundInput, actorId: string): Promise<RefundResult> =>
  prisma.$transaction(async (tx) => {
    const payment = await tx.subscriptionPayment.findUnique({
      where: { id: paymentId },
      include: { subscription: true },
    });

    if (!payment) return { error: "NOT_FOUND" as const };
    if (payment.status !== "SUCCESS" && payment.status !== "PARTIALLY_REFUNDED") {
      return { error: "NOT_PAID" as const, status: payment.status };
    }

    const remaining = payment.amount.sub(payment.refundedAmount);
    const amount = input.amount ?? remaining;

    if (amount.greaterThan(remaining) || amount.lessThanOrEqualTo(0)) {
      return { error: "TOO_MUCH" as const, remaining };
    }

    const refundedAmount = payment.refundedAmount.add(amount);
    const fullyRefunded = refundedAmount.equals(payment.amount);

    // Guard against two refunds of the same payment at once.
    const { count } = await tx.subscriptionPayment.updateMany({
      where: { id: payment.id, refundedAmount: payment.refundedAmount },
      data: { refundedAmount, status: fullyRefunded ? "REFUNDED" : "PARTIALLY_REFUNDED" },
    });

    if (count === 0) return { error: "CONFLICT" as const };

    const refund = await tx.paymentRefund.create({
      data: {
        paymentId: payment.id,
        amount,
        reason: input.reason,
        method: input.method,
        referenceNo: input.referenceNo ?? null,
        refundedAt: input.refundedAt ?? new Date(),
        createdById: actorId,
      },
    });

    let cancelledSubscriptionId: string | null = null;
    const subscription = payment.subscription;
    const now = new Date();
    const stillOpen =
      subscription.status === "PAST_DUE" ||
      subscription.status === "PENDING" ||
      ((subscription.status === "ACTIVE" || subscription.status === "TRIAL") && subscription.endsAt > now);

    if (fullyRefunded && stillOpen) {
      const running = subscription.startsAt <= now && subscription.endsAt > now;

      await tx.subscription.update({
        where: { id: subscription.id },
        data: {
          status: "CANCELLED",
          cancelledAt: now,
          cancelReason: `Refunded: ${input.reason}`.slice(0, 500),
          ...(running && { endsAt: now }),
          ...(subscription.status === "PAST_DUE" && { graceEndsAt: now }),
          scheduledPlanId: null,
          scheduledBillingCycle: null,
          cancelAtPeriodEnd: false,
        },
      });

      cancelledSubscriptionId = subscription.id;

      const access = await tx.subscription.count({
        where: { branchId: subscription.branchId, ...accessSubscriptionWhere(now) },
      });

      if (access === 0) {
        await tx.branch.updateMany({
          where: { id: subscription.branchId, status: "ACTIVE" },
          data: { status: "INACTIVE" },
        });
      }
    }

    return {
      error: null,
      refund,
      payment: {
        id: payment.id,
        status: fullyRefunded ? "REFUNDED" : "PARTIALLY_REFUNDED",
        amount: payment.amount,
        refundedAmount,
      },
      fullyRefunded,
      cancelledSubscriptionId,
      branchId: subscription.branchId,
    };
  });

// ---- Reminders ----

// Running periods and trials ending within `maxDays` that nobody has renewed
// or started paying for, on branches that are not suspended.
export const findReminderCandidates = (now: Date, maxDays: number, take: number) =>
  prisma.subscription.findMany({
    where: {
      ...liveSubscriptionWhere(now),
      endsAt: { gt: now, lte: new Date(now.getTime() + maxDays * DAY_MS) },
      cancelAtPeriodEnd: false,
      branch: {
        deletedAt: null,
        status: { not: "SUSPENDED" },
        admin: { deletedAt: null, status: "ACTIVE" },
        subscriptions: { none: { OR: [{ status: "PENDING" }, { status: "ACTIVE", startsAt: { gt: now } }] } },
        // Autopay renews by itself: no "please renew" reminders.
        autopayMandates: { none: { status: { in: ["AUTHENTICATED", "ACTIVE"] } } },
      },
    },
    select: {
      ...dueRowSelect,
      reminders: {
        where: { trigger: "AUTO" },
        select: { channel: true, daysBefore: true, status: true, attempts: true },
      },
    },
    orderBy: { endsAt: "asc" },
    take,
  });

export interface ReminderLog {
  subscriptionId: string;
  branchId: string;
  adminId: string;
  kind: ReminderKind;
  trigger: ReminderTrigger;
  channel: ReminderChannel;
  daysBefore: number | null;
  recipient: string;
  status: ReminderStatus;
  error: string | null;
  sentById: string | null;
}

export const createReminderLog = (log: ReminderLog) => prisma.billingReminder.create({ data: log });

// Automatic reminders keep one row per (subscription, channel, day): a retry
// after a failure updates it instead of adding another.
export const upsertAutoReminderLog = (log: ReminderLog & { daysBefore: number }) =>
  prisma.billingReminder.upsert({
    where: {
      subscriptionId_channel_daysBefore: {
        subscriptionId: log.subscriptionId,
        channel: log.channel,
        daysBefore: log.daysBefore,
      },
    },
    create: log,
    update: { status: log.status, error: log.error, recipient: log.recipient, attempts: { increment: 1 } },
  });

export const findReminderPage = async (query: ReminderListQuery, skip: number, take: number) => {
  const where: Prisma.BillingReminderWhereInput = {
    ...(query.adminId && { adminId: query.adminId }),
    ...(query.branchId && { branchId: query.branchId }),
    ...(query.kind && { kind: query.kind }),
    ...(query.trigger && { trigger: query.trigger }),
    ...(query.status && { status: query.status }),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.billingReminder.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take,
      select: {
        id: true,
        kind: true,
        trigger: true,
        channel: true,
        daysBefore: true,
        recipient: true,
        status: true,
        error: true,
        attempts: true,
        createdAt: true,
        updatedAt: true,
        subscriptionId: true,
        branch: { select: { id: true, name: true, code: true } },
        admin: { select: { id: true, name: true, adminProfile: { select: { businessName: true } } } },
        sentBy: { select: { id: true, name: true } },
      },
    }),
    prisma.billingReminder.count({ where }),
  ]);

  return { rows, total };
};
