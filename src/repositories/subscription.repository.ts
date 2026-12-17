import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import type {
  BillingCycle,
  PaymentMethod,
  Plan,
  SubscriptionStatus,
} from "../../generated/prisma/client.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";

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
  // null when no payment row is needed (trial or free plan)
  payment: {
    status: "PENDING" | "SUCCESS";
    method: PaymentMethod;
    referenceNo?: string | null;
  } | null;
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
      createdById,
    },
  });

  let payment = null;

  if (terms.payment) {
    const isPaid = terms.payment.status === "SUCCESS";

    payment = await tx.subscriptionPayment.create({
      data: {
        subscriptionId: subscription.id,
        amount: terms.price,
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
