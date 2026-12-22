import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import type {
  BillingCycle,
  PaymentMethod,
  Plan,
  SubscriptionChangeType,
  SubscriptionStatus,
} from "../../generated/prisma/client.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { taxForBranch } from "./billing-settings.repository.js";
import { issueInvoicesForSubscription } from "./invoice.repository.js";

type Tx = Prisma.TransactionClient;

// How a new branch subscription should start (request fields shared by
// "create tenant" and "add branch").
export interface SubscriptionChoice {
  startTrial: boolean;
  planCode?: string;
  billingCycle: "MONTHLY" | "YEARLY";
  paymentStatus?: "PENDING" | "SUCCESS";
  paymentMethod?: PaymentMethod;
  referenceNo?: string | null;
}

export interface SubscriptionTerms {
  plan: Plan;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  startsAt: Date;
  endsAt: Date;
  price: Prisma.Decimal;
  // null when no payment row is needed (trial, free plan, nothing due)
  payment: {
    status: "PENDING" | "SUCCESS";
    method: PaymentMethod;
    referenceNo?: string | null;
    amount?: Prisma.Decimal; // before tax; defaults to price (less after a proration credit)
  } | null;
  // Plan changes and renewals (see super-admin.subscription.service.ts)
  changeType?: SubscriptionChangeType;
  previousSubscriptionId?: string | null;
  prorationCredit?: Prisma.Decimal | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export const addMonths = (date: Date, months: number): Date => {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
};

// End of one paid billing period that starts at `from`.
export const addBillingCycle = (from: Date, cycle: BillingCycle): Date => {
  if (cycle === "YEARLY") return addMonths(from, 12);
  if (cycle === "MONTHLY") return addMonths(from, 1);

  throw new ConflictError("Trial subscriptions are not billed");
};

// A tenant gets at most one free trial, across all its branches.
export const hasTenantUsedTrial = async (tx: Tx, adminId: string) => {
  const count = await tx.subscription.count({
    where: { billingCycle: "TRIAL", branch: { adminId } },
  });

  return count > 0;
};

// Work out plan, status, dates and price for a new branch subscription.
// `adminId` is null when the tenant is being created in the same request.
export const resolveSubscriptionTerms = async (
  tx: Tx,
  choice: SubscriptionChoice,
  adminId: string | null
): Promise<SubscriptionTerms> => {
  const now = new Date();

  if (choice.startTrial) {
    const settings = await tx.trialSettings.findUnique({
      where: { id: 1 },
      include: { plan: true },
    });

    if (!settings?.isEnabled || !settings.plan || !settings.plan.isActive) {
      throw new BadRequestError("Free trial is not available right now");
    }

    if (adminId && (await hasTenantUsedTrial(tx, adminId))) {
      throw new ConflictError("This tenant has already used its free trial");
    }

    return {
      plan: settings.plan,
      billingCycle: "TRIAL",
      status: "TRIAL",
      startsAt: now,
      endsAt: new Date(now.getTime() + settings.trialDays * DAY_MS),
      price: new Prisma.Decimal(0),
      payment: null,
    };
  }

  if (!choice.planCode) {
    throw new BadRequestError("planCode is required unless startTrial is true");
  }

  const plan = await tx.plan.findFirst({
    where: { code: choice.planCode, isActive: true },
  });

  if (!plan) {
    throw new NotFoundError("Active subscription plan not found");
  }

  const price =
    choice.billingCycle === "YEARLY" ? plan.yearlyPrice : plan.monthlyPrice;

  if (price === null) {
    throw new BadRequestError(`Plan ${plan.name} does not offer yearly billing`);
  }

  const endsAt = addBillingCycle(now, choice.billingCycle);

  // Free plan: active straight away, nothing to pay.
  if (price.isZero()) {
    return {
      plan,
      billingCycle: choice.billingCycle,
      status: "ACTIVE",
      startsAt: now,
      endsAt,
      price,
      payment: null,
    };
  }

  if (!choice.paymentStatus || !choice.paymentMethod) {
    throw new BadRequestError(
      "paymentStatus and paymentMethod are required for a paid plan"
    );
  }

  return {
    plan,
    billingCycle: choice.billingCycle,
    // Pending subscriptions get fresh dates when the payment is verified.
    status: choice.paymentStatus === "SUCCESS" ? "ACTIVE" : "PENDING",
    startsAt: now,
    endsAt,
    price,
    payment: {
      status: choice.paymentStatus,
      method: choice.paymentMethod,
      referenceNo: choice.referenceNo,
    },
  };
};

// A branch can be used while its subscription is active or in trial.
export const branchStatusFor = (terms: SubscriptionTerms) =>
  terms.status === "ACTIVE" || terms.status === "TRIAL" ? "ACTIVE" : "INACTIVE";

// Create the subscription (and its payment, if any) for a branch.
export const createSubscriptionForBranch = async (
  tx: Tx,
  branchId: string,
  terms: SubscriptionTerms,
  createdById: string
) => {
  const now = new Date();

  const subscription = await tx.subscription.create({
    data: {
      branchId,
      planId: terms.plan.id,
      status: terms.status,
      billingCycle: terms.billingCycle,
      startsAt: terms.startsAt,
      endsAt: terms.endsAt,
      pricePaid: terms.price,
      maxStaffSeats: terms.plan.maxStaffSeats,
      maxBillsPerMonth: terms.plan.maxBillsPerMonth,
      maxMessagesPerMonth: terms.plan.maxMessagesPerMonth,
      storageLimitMb: terms.plan.storageLimitMb,
      changeType: terms.changeType ?? "NEW",
      previousSubscriptionId: terms.previousSubscriptionId ?? null,
      prorationCredit: terms.prorationCredit ?? null,
      createdById,
    },
  });

  let payment = null;

  if (terms.payment) {
    const isPaid = terms.payment.status === "SUCCESS";
    // GST (when enabled in billing settings) is added on top of the price.
    const tax = await taxForBranch(tx, branchId, terms.payment.amount ?? terms.price);

    payment = await tx.subscriptionPayment.create({
      data: {
        subscriptionId: subscription.id,
        amount: tax.total,
        taxableAmount: tax.taxable,
        taxAmount: tax.tax,
        currency: terms.plan.currency,
        method: terms.payment.method,
        status: terms.payment.status,
        referenceNo: terms.payment.referenceNo,
        recordedById: createdById,
        // A payment the super admin records as received counts as verified.
        paidAt: isPaid ? now : null,
        verifiedById: isPaid ? createdById : null,
        verifiedAt: isPaid ? now : null,
      },
    });
  }

  // Paid and running at once (new tenant or branch): invoice now. Rows that
  // start PENDING are invoiced by activateSubscription.
  if (subscription.status === "ACTIVE" && payment?.status === "SUCCESS") {
    await issueInvoicesForSubscription(tx, subscription.id);
  }

  return { subscription, payment };
};

// ---- Trial expiry ----

export const findExpiredTrials = async (now: Date, take: number) => {
  return prisma.subscription.findMany({
    where: { status: "TRIAL", endsAt: { lte: now } },
    select: {
      id: true,
      endsAt: true,
      branch: { select: { id: true, name: true, adminId: true } },
      plan: { select: { name: true } },
    },
    orderBy: { endsAt: "asc" },
    take,
  });
};

// Mark a trial expired. The branch is deactivated unless it already has a
// paid ACTIVE subscription (for example, the tenant paid before the trial ended).
// Returns false if the subscription was no longer in TRIAL (handled elsewhere).
export const expireTrialSubscription = async (subscriptionId: string, branchId: string) => {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.subscription.updateMany({
      where: { id: subscriptionId, status: "TRIAL" },
      data: { status: "EXPIRED" },
    });

    if (count === 0) return false;

    const activePaid = await tx.subscription.count({
      where: { branchId, status: "ACTIVE" },
    });

    if (activePaid === 0) {
      await tx.branch.updateMany({
        where: { id: branchId, status: "ACTIVE" },
        data: { status: "INACTIVE" },
      });
    }

    return true;
  });
};

// Plan summary returned with tenant and branch creation.
export const planSummary = (terms: SubscriptionTerms) => ({
  id: terms.plan.id,
  name: terms.plan.name,
  code: terms.plan.code,
  billingCycle: terms.billingCycle,
  price: terms.price,
  currency: terms.plan.currency,
  maxStaffSeats: terms.plan.maxStaffSeats,
  isTrial: terms.billingCycle === "TRIAL",
});

// ---- Current state of a branch's subscriptions ----

type Db = Tx | typeof prisma;

// The row that gives a branch access right now.
export const liveSubscriptionWhere = (now: Date) =>
  ({
    status: { in: ["ACTIVE", "TRIAL"] },
    startsAt: { lte: now },
    endsAt: { gt: now },
  }) satisfies Prisma.SubscriptionWhereInput;

// A paid period that ended unpaid but is still inside its grace days.
export const inGraceWhere = (now: Date) =>
  ({ status: "PAST_DUE", graceEndsAt: { gt: now } }) satisfies Prisma.SubscriptionWhereInput;

// Rows that let a branch work right now: a running period or trial, or grace.
export const accessSubscriptionWhere = (now: Date) =>
  ({ OR: [liveSubscriptionWhere(now), inGraceWhere(now)] }) satisfies Prisma.SubscriptionWhereInput;

// Where a renewal or plan change paid during grace starts: at the end of the
// lapsed period, so the grace days are paid for. If that period would already
// be over, it starts now.
export const resumeStart = (
  pastDue: { endsAt: Date } | null,
  cycle: BillingCycle,
  now: Date
): Date =>
  pastDue && addBillingCycle(pastDue.endsAt, cycle) > now ? pastDue.endsAt : now;

const subscriptionStateInclude = {
  plan: { select: { id: true, code: true, name: true, currency: true, isActive: true } },
  scheduledPlan: { select: { id: true, code: true, name: true } },
} satisfies Prisma.SubscriptionInclude;

export type BranchSubscription = Prisma.SubscriptionGetPayload<{
  include: typeof subscriptionStateInclude;
}>;

// current  = gives access now (ACTIVE or TRIAL)
// upcoming = paid renewal that starts when current ends
// pending  = waiting for its payment to be verified
// pastDue  = period ended unpaid, branch still works until graceEndsAt
// latest   = most recent row of any status (for expired branches)
export const findBranchSubscriptionState = async (db: Db, branchId: string, now: Date) => {
  const [current, upcoming, pending, pastDue, latest] = await Promise.all([
    db.subscription.findFirst({
      where: { branchId, ...liveSubscriptionWhere(now) },
      include: subscriptionStateInclude,
      orderBy: { endsAt: "desc" },
    }),
    db.subscription.findFirst({
      where: { branchId, status: "ACTIVE", startsAt: { gt: now } },
      include: subscriptionStateInclude,
      orderBy: { startsAt: "asc" },
    }),
    db.subscription.findFirst({
      where: { branchId, status: "PENDING" },
      include: subscriptionStateInclude,
      orderBy: { createdAt: "desc" },
    }),
    db.subscription.findFirst({
      where: { branchId, status: "PAST_DUE" },
      include: subscriptionStateInclude,
      orderBy: { endsAt: "desc" },
    }),
    db.subscription.findFirst({
      where: { branchId, status: { not: "PENDING" } },
      include: subscriptionStateInclude,
      orderBy: [{ endsAt: "desc" }, { createdAt: "desc" }],
    }),
  ]);

  return { current, upcoming, pending, pastDue, latest };
};

// Price per month, to compare plans billed monthly and yearly.
export const monthlyEquivalent = (price: Prisma.Decimal, cycle: BillingCycle) =>
  cycle === "TRIAL" ? new Prisma.Decimal(0) : cycle === "YEARLY" ? price.div(12) : price;

export const planPriceFor = (plan: Plan, cycle: "MONTHLY" | "YEARLY"): Prisma.Decimal => {
  const price = cycle === "YEARLY" ? plan.yearlyPrice : plan.monthlyPrice;

  if (price === null) {
    throw new BadRequestError(`Plan ${plan.name} does not offer yearly billing`);
  }

  return price;
};

// Start a subscription once it is paid (or costs nothing).
// - A renewal (startsAt at or after the previous row's end) waits for the
//   previous row to finish, then runs one billing period.
// - After a lapsed period (previous row PAST_DUE) it starts where that period
//   ended, and the lapsed row becomes EXPIRED.
// - Anything else starts now and ends the previous row at once
//   (TRIAL -> EXPIRED, paid -> CANCELLED).
// Paid payments of the row are invoiced here.
export const activateSubscription = async (tx: Tx, subscriptionId: string, now: Date) => {
  const subscription = await tx.subscription.findUniqueOrThrow({
    where: { id: subscriptionId },
    include: { previousSubscription: true },
  });

  if (subscription.billingCycle === "TRIAL") {
    throw new ConflictError("Trial subscriptions are not activated by payment");
  }

  const previous = subscription.previousSubscription;
  const previousIsLive =
    previous !== null &&
    (previous.status === "ACTIVE" || previous.status === "TRIAL") &&
    previous.endsAt > now;
  const waitsForPrevious =
    previousIsLive && subscription.startsAt.getTime() >= previous.endsAt.getTime();

  const previousPastDue = previous !== null && previous.status === "PAST_DUE";

  const startsAt = waitsForPrevious
    ? previous.endsAt
    : previousPastDue
      ? resumeStart(previous, subscription.billingCycle, now)
      : now;
  const endsAt = addBillingCycle(startsAt, subscription.billingCycle);

  if (previous && previousPastDue) {
    await tx.subscription.update({
      where: { id: previous.id },
      data: {
        status: "EXPIRED",
        graceEndsAt: now,
        scheduledPlanId: null,
        scheduledBillingCycle: null,
      },
    });
  } else if (previous && previousIsLive && !waitsForPrevious) {
    await tx.subscription.update({
      where: { id: previous.id },
      data: {
        status: previous.billingCycle === "TRIAL" ? "EXPIRED" : "CANCELLED",
        endsAt: now,
        cancelledAt: previous.billingCycle === "TRIAL" ? null : now,
        cancelReason:
          previous.billingCycle === "TRIAL" ? null : `Replaced (${subscription.changeType.toLowerCase()})`,
        scheduledPlanId: null,
        scheduledBillingCycle: null,
        cancelAtPeriodEnd: false,
      },
    });
  } else if (previous && waitsForPrevious) {
    // The renewal is paid: any scheduled change or cancellation is used up.
    await tx.subscription.update({
      where: { id: previous.id },
      data: { scheduledPlanId: null, scheduledBillingCycle: null, cancelAtPeriodEnd: false },
    });
  }

  const activated = await tx.subscription.update({
    where: { id: subscription.id },
    data: { status: "ACTIVE", startsAt, endsAt },
  });

  // A staff-suspended branch stays suspended.
  await tx.branch.updateMany({
    where: { id: subscription.branchId, status: "INACTIVE" },
    data: { status: "ACTIVE" },
  });

  // Any other lapsed period of the branch is now settled.
  await tx.subscription.updateMany({
    where: { branchId: subscription.branchId, status: "PAST_DUE", id: { not: subscription.id } },
    data: { status: "EXPIRED", graceEndsAt: now },
  });

  await issueInvoicesForSubscription(tx, subscription.id);

  return activated;
};

// ---- End of paid periods (run by the subscription job) ----

// Paid rows whose period is over and that can be closed now: those set to
// cancel at period end, and those already followed by a live row. A paid row
// that simply ran out (no renewal) is left for overdue handling in billing.
export const findEndedPaidSubscriptions = async (now: Date, take: number) => {
  return prisma.subscription.findMany({
    where: {
      status: "ACTIVE",
      billingCycle: { in: ["MONTHLY", "YEARLY"] },
      endsAt: { lte: now },
      OR: [
        { cancelAtPeriodEnd: true },
        { branch: { subscriptions: { some: liveSubscriptionWhere(now) } } },
      ],
    },
    select: {
      id: true,
      cancelAtPeriodEnd: true,
      branch: { select: { id: true, name: true, adminId: true } },
      plan: { select: { name: true } },
    },
    orderBy: { endsAt: "asc" },
    take,
  });
};

export const closeEndedPaidSubscription = async (
  subscriptionId: string,
  branchId: string,
  cancelAtPeriodEnd: boolean,
  now: Date
) => {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.subscription.updateMany({
      where: { id: subscriptionId, status: "ACTIVE", endsAt: { lte: now } },
      data: cancelAtPeriodEnd
        ? { status: "CANCELLED", cancelledAt: now }
        : { status: "EXPIRED" },
    });

    if (count === 0) return false;

    const live = await tx.subscription.count({ where: { branchId, ...accessSubscriptionWhere(now) } });

    if (live === 0) {
      await tx.branch.updateMany({
        where: { id: branchId, status: "ACTIVE" },
        data: { status: "INACTIVE" },
      });
    }

    return true;
  });
};

// ---- Overdue: paid periods that ran out with no renewal ----

// Paid rows whose period is over, with nothing else running on the branch.
// (Rows set to cancel at period end, or already renewed, are closed by
// closeEndedPaidSubscription instead.)
export const findLapsedPaidSubscriptions = async (now: Date, take: number) => {
  return prisma.subscription.findMany({
    where: {
      status: "ACTIVE",
      billingCycle: { in: ["MONTHLY", "YEARLY"] },
      endsAt: { lte: now },
      cancelAtPeriodEnd: false,
      branch: { subscriptions: { none: liveSubscriptionWhere(now) } },
    },
    select: {
      id: true,
      endsAt: true,
      branch: { select: { id: true, name: true, adminId: true } },
      plan: { select: { name: true } },
    },
    orderBy: { endsAt: "asc" },
    take,
  });
};

const deactivateBranchWithoutAccess = async (tx: Tx, branchId: string, now: Date) => {
  const access = await tx.subscription.count({ where: { branchId, ...accessSubscriptionWhere(now) } });

  if (access === 0) {
    await tx.branch.updateMany({ where: { id: branchId, status: "ACTIVE" }, data: { status: "INACTIVE" } });
  }
};

const DAY = 24 * 60 * 60 * 1000;

// Start the grace period (endsAt + graceDays). With no grace left, the row
// expires at once and the branch becomes INACTIVE.
export const markSubscriptionPastDue = async (
  subscriptionId: string,
  branchId: string,
  endsAt: Date,
  graceDays: number,
  now: Date
): Promise<"PAST_DUE" | "EXPIRED" | null> => {
  const graceEndsAt = new Date(endsAt.getTime() + graceDays * DAY);
  const status = graceEndsAt > now ? "PAST_DUE" : "EXPIRED";

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.subscription.updateMany({
      where: { id: subscriptionId, status: "ACTIVE", endsAt: { lte: now } },
      data: { status, graceEndsAt },
    });

    if (count === 0) return null;
    if (status === "EXPIRED") await deactivateBranchWithoutAccess(tx, branchId, now);

    return status;
  });
};

export const findGraceEndedSubscriptions = async (now: Date, take: number) => {
  return prisma.subscription.findMany({
    where: { status: "PAST_DUE", graceEndsAt: { lte: now } },
    select: {
      id: true,
      branch: { select: { id: true, name: true, adminId: true } },
      plan: { select: { name: true } },
    },
    orderBy: { graceEndsAt: "asc" },
    take,
  });
};

// Grace is over and still unpaid: EXPIRED, and the branch becomes INACTIVE.
export const expirePastDueSubscription = async (subscriptionId: string, branchId: string, now: Date) => {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.subscription.updateMany({
      where: { id: subscriptionId, status: "PAST_DUE", graceEndsAt: { lte: now } },
      data: { status: "EXPIRED" },
    });

    if (count === 0) return false;

    await deactivateBranchWithoutAccess(tx, branchId, now);
    return true;
  });
};
