import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { BillingCycle, Plan, SubscriptionChangeType } from "../../generated/prisma/client.js";
import {
  activateSubscription,
  addBillingCycle,
  createSubscriptionForBranch,
  findBranchSubscriptionState,
  monthlyEquivalent,
  planPriceFor,
  resumeStart,
  type BranchSubscription,
} from "../repositories/subscription.repository.js";
import { taxForBranch } from "../repositories/billing-settings.repository.js";
import type {
  CancelSubscriptionBody,
  ChangePlanBody,
  ExtendTrialBody,
  PlanQuoteQuery,
  RenewSubscriptionBody,
} from "../schemas/super-admin.tenant.schema.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";

// Branch subscription changes made by platform staff. Payments are manual for
// now: the request says whether the money is already received (SUCCESS) or
// should wait in the pending-payments list (PENDING).
//
// Rules:
// - Upgrade: starts now. The unused part of the current period is credited
//   against the first payment (prorationCredit). No refunds.
// - Downgrade and monthly <-> yearly: scheduled for the end of the period by
//   default; the next renewal uses the new plan.
// - Trial -> paid: starts now.
// - Only one PENDING row and one prepaid renewal per branch at a time.
// - Paid during grace (PAST_DUE): the new period starts where the lapsed one
//   ended, so the grace days are paid for.
// - Amounts here are before tax; GST is added to the payment (see
//   createSubscriptionForBranch) and shown in the quote.

type Tx = Prisma.TransactionClient;
type ApplyAt = "NOW" | "PERIOD_END";

export const TRIAL_MAX_TOTAL_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

const ZERO = new Prisma.Decimal(0);
const round2 = (value: Prisma.Decimal) => value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

const getBranchOrThrow = async (db: Tx | typeof prisma, branchId: string) => {
  const branch = await db.branch.findFirst({
    where: { id: branchId, deletedAt: null, admin: { deletedAt: null } },
    select: { id: true, name: true, adminId: true, status: true },
  });

  if (!branch) throw new NotFoundError("Branch not found");

  return branch;
};

const getActivePlanOrThrow = async (tx: Tx, planCode: string) => {
  const plan = await tx.plan.findFirst({ where: { code: planCode, isActive: true } });

  if (!plan) throw new NotFoundError(`Active plan ${planCode} not found`);

  return plan;
};

// What kind of change moving from `from` to (plan, cycle) is.
export const classifyChange = (
  from: Pick<BranchSubscription, "billingCycle" | "planId" | "pricePaid">,
  plan: Plan,
  cycle: "MONTHLY" | "YEARLY",
  price: Prisma.Decimal
): SubscriptionChangeType => {
  if (from.billingCycle === "TRIAL") return "TRIAL_CONVERSION";

  if (from.planId === plan.id) {
    return from.billingCycle === cycle ? "RENEWAL" : "CYCLE_CHANGE";
  }

  return monthlyEquivalent(price, cycle).greaterThanOrEqualTo(
    monthlyEquivalent(from.pricePaid, from.billingCycle)
  )
    ? "UPGRADE"
    : "DOWNGRADE";
};

// Unused value of a paid period, from now to its end.
const unusedValue = (subscription: BranchSubscription, now: Date) => {
  if (subscription.billingCycle === "TRIAL" || subscription.pricePaid.isZero()) return ZERO;

  const total = subscription.endsAt.getTime() - subscription.startsAt.getTime();
  const remaining = subscription.endsAt.getTime() - now.getTime();

  if (total <= 0 || remaining <= 0) return ZERO;

  return round2(subscription.pricePaid.mul(remaining).div(total));
};

const summarize = (subscription: BranchSubscription | null) =>
  subscription && {
    id: subscription.id,
    status: subscription.status,
    billingCycle: subscription.billingCycle,
    plan: subscription.plan,
    pricePaid: subscription.pricePaid,
    startsAt: subscription.startsAt,
    endsAt: subscription.endsAt,
  };

// Work out a plan change without writing anything. Used by the quote
// endpoint and by changePlan, so the preview always matches what happens.
const planChange = async (
  tx: Tx,
  branchId: string,
  input: { planCode: string; billingCycle: "MONTHLY" | "YEARLY"; applyAt?: ApplyAt },
  now: Date
) => {
  const state = await findBranchSubscriptionState(tx, branchId, now);

  if (state.pending) {
    throw new ConflictError(
      "A payment for this branch is waiting for verification. Verify or reject it first"
    );
  }

  if (state.upcoming) {
    throw new ConflictError(
      `The next period is already paid (starts ${state.upcoming.startsAt.toISOString()}). Cancel it before changing the plan`
    );
  }

  const plan = await getActivePlanOrThrow(tx, input.planCode);
  const price = planPriceFor(plan, input.billingCycle);
  const current = state.current;
  // A lapsed period in grace is what the branch is on, even if a later row
  // (a cancelled renewal, say) exists.
  const base = current ?? state.pastDue ?? state.latest;

  const changeType: SubscriptionChangeType = base
    ? classifyChange(base, plan, input.billingCycle, price)
    : "NEW";

  if (current && changeType === "RENEWAL") {
    throw new ConflictError("The branch is already on this plan and billing cycle. Use renew instead");
  }

  // Only a running paid period can wait; everything else starts now.
  const canWait = current !== null && current.billingCycle !== "TRIAL";
  const defaultApplyAt: ApplyAt =
    canWait && (changeType === "DOWNGRADE" || changeType === "CYCLE_CHANGE") ? "PERIOD_END" : "NOW";
  const applyAt = input.applyAt ?? defaultApplyAt;

  if (applyAt === "PERIOD_END" && !canWait) {
    throw new BadRequestError(
      current
        ? "A trial cannot be changed at period end. Convert it now (applyAt NOW)"
        : "The branch has no running paid period. The new plan starts now (applyAt NOW)"
    );
  }

  const prorationCredit = applyAt === "NOW" && current ? unusedValue(current, now) : ZERO;
  const amountDue = applyAt === "NOW" ? Prisma.Decimal.max(ZERO, price.sub(prorationCredit)) : ZERO;
  const startsAt =
    applyAt === "NOW" ? resumeStart(state.pastDue, input.billingCycle, now) : current!.endsAt;
  const tax = await taxForBranch(tx, branchId, amountDue);

  return {
    state,
    plan,
    billingCycle: input.billingCycle as BillingCycle,
    price,
    changeType,
    applyAt,
    defaultApplyAt,
    prorationCredit,
    amountDue,
    tax,
    startsAt,
    endsAt: addBillingCycle(startsAt, input.billingCycle),
  };
};

const formatQuote = (quote: Awaited<ReturnType<typeof planChange>>) => ({
  changeType: quote.changeType,
  applyAt: quote.applyAt,
  defaultApplyAt: quote.defaultApplyAt,
  current: summarize(quote.state.current),
  newPlan: {
    id: quote.plan.id,
    code: quote.plan.code,
    name: quote.plan.name,
    currency: quote.plan.currency,
  },
  billingCycle: quote.billingCycle,
  price: quote.price,
  prorationCredit: quote.prorationCredit,
  amountDue: quote.amountDue, // before tax
  tax: {
    type: quote.tax.taxType,
    rate: quote.tax.taxRate,
    cgst: quote.tax.cgst,
    sgst: quote.tax.sgst,
    igst: quote.tax.igst,
    amount: quote.tax.tax,
  },
  totalDue: quote.tax.total, // what the tenant pays
  pastDue: summarize(quote.state.pastDue),
  startsAt: quote.startsAt,
  endsAt: quote.endsAt,
  note:
    quote.applyAt === "PERIOD_END"
      ? "Nothing is charged now. The next renewal uses the new plan."
      : quote.amountDue.isZero()
        ? "Nothing to pay: the change starts at once."
        : "The change starts once this amount is paid.",
});

export const quotePlanChange = async (branchId: string, query: PlanQuoteQuery) => {
  await getBranchOrThrow(prisma, branchId);

  return prisma.$transaction((tx) => planChange(tx, branchId, query, new Date()).then(formatQuote));
};

const requirePayment = (
  amount: Prisma.Decimal,
  body: { paymentStatus?: "PENDING" | "SUCCESS"; paymentMethod?: string }
) => {
  if (amount.greaterThan(0) && (!body.paymentStatus || !body.paymentMethod)) {
    throw new BadRequestError(
      `paymentStatus and paymentMethod are required: ${amount.toString()} is due`
    );
  }
};

export const changePlan = async (branchId: string, body: ChangePlanBody, actorId: string) => {
  const branch = await getBranchOrThrow(prisma, branchId);

  const result = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const quote = await planChange(tx, branchId, body, now);

    if (quote.applyAt === "PERIOD_END") {
      const current = quote.state.current!;

      await tx.subscription.update({
        where: { id: current.id },
        data: {
          scheduledPlanId: quote.plan.id,
          scheduledBillingCycle: quote.billingCycle,
          cancelAtPeriodEnd: false,
        },
      });

      return { outcome: "SCHEDULED" as const, quote, subscription: null, payment: null };
    }

    requirePayment(quote.amountDue, body);

    const paidNow = quote.amountDue.isZero() || body.paymentStatus === "SUCCESS";
    const previous = quote.state.current ?? quote.state.pastDue ?? quote.state.latest;

    const { subscription, payment } = await createSubscriptionForBranch(
      tx,
      branchId,
      {
        plan: quote.plan,
        billingCycle: quote.billingCycle,
        status: "PENDING",
        startsAt: now,
        endsAt: quote.endsAt,
        price: quote.price,
        payment: quote.amountDue.isZero()
          ? null
          : {
              status: body.paymentStatus!,
              method: body.paymentMethod!,
              referenceNo: body.referenceNo,
              amount: quote.amountDue,
            },
        changeType: quote.changeType,
        previousSubscriptionId: previous?.id ?? null,
        prorationCredit: quote.prorationCredit.isZero() ? null : quote.prorationCredit,
      },
      actorId
    );

    const activated = paidNow ? await activateSubscription(tx, subscription.id, now) : subscription;

    return {
      outcome: paidNow ? ("ACTIVATED" as const) : ("PAYMENT_PENDING" as const),
      quote,
      subscription: activated,
      payment,
    };
  });

  return { branch, ...result, quote: formatQuote(result.quote) };
};

export const cancelScheduledChange = async (branchId: string) => {
  const branch = await getBranchOrThrow(prisma, branchId);
  const { current } = await findBranchSubscriptionState(prisma, branchId, new Date());

  if (!current?.scheduledPlan) {
    throw new ConflictError("This branch has no scheduled plan change");
  }

  await prisma.subscription.update({
    where: { id: current.id },
    data: { scheduledPlanId: null, scheduledBillingCycle: null },
  });

  return { branch, cancelled: { plan: current.scheduledPlan, billingCycle: current.scheduledBillingCycle } };
};

// Pay for the next period. Uses the scheduled plan if there is one, otherwise
// the current plan at today's price. Starts when the current period ends, or
// now if the branch has already run out.
export const renewSubscription = async (
  branchId: string,
  body: RenewSubscriptionBody,
  actorId: string
) => {
  const branch = await getBranchOrThrow(prisma, branchId);

  const result = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const state = await findBranchSubscriptionState(tx, branchId, now);

    if (state.pending) {
      throw new ConflictError(
        "A payment for this branch is waiting for verification. Verify or reject it first"
      );
    }

    if (state.upcoming) {
      throw new ConflictError(
        `Already renewed: the next period starts ${state.upcoming.startsAt.toISOString()}`
      );
    }

    const base = state.current ?? state.pastDue ?? state.latest;

    if (!base) {
      throw new BadRequestError("This branch has no subscription to renew. Use change plan");
    }

    if (base.billingCycle === "TRIAL") {
      throw new BadRequestError("A trial is not renewed. Use change plan to move it to a paid plan");
    }

    const current = state.current;
    const planId = current?.scheduledPlanId ?? base.planId;
    const cycle = (current?.scheduledBillingCycle ?? base.billingCycle) as "MONTHLY" | "YEARLY";
    const plan = await tx.plan.findUniqueOrThrow({ where: { id: planId } });

    if (!plan.isActive) {
      throw new ConflictError(`Plan ${plan.name} is archived. Use change plan to choose another plan`);
    }

    const price = planPriceFor(plan, cycle);
    requirePayment(price, body);

    const startsAt = current ? current.endsAt : resumeStart(state.pastDue, cycle, now);
    const changeType =
      current?.scheduledPlanId ? classifyChange(base, plan, cycle, price) : "RENEWAL";
    const paidNow = price.isZero() || body.paymentStatus === "SUCCESS";

    const { subscription, payment } = await createSubscriptionForBranch(
      tx,
      branchId,
      {
        plan,
        billingCycle: cycle,
        status: "PENDING",
        startsAt,
        endsAt: addBillingCycle(startsAt, cycle),
        price,
        payment: price.isZero()
          ? null
          : { status: body.paymentStatus!, method: body.paymentMethod!, referenceNo: body.referenceNo },
        changeType,
        previousSubscriptionId: base.id,
      },
      actorId
    );

    const activated = paidNow ? await activateSubscription(tx, subscription.id, now) : subscription;

    return {
      outcome: paidNow ? ("ACTIVATED" as const) : ("PAYMENT_PENDING" as const),
      changeType,
      plan: { id: plan.id, code: plan.code, name: plan.name },
      subscription: activated,
      payment,
    };
  });

  return { branch, ...result };
};

// Add days to a running trial, or reopen an expired one (if the branch has
// nothing else). A trial lasts at most TRIAL_MAX_TOTAL_DAYS in total.
export const extendTrial = async (branchId: string, body: ExtendTrialBody) => {
  const branch = await getBranchOrThrow(prisma, branchId);

  const result = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const state = await findBranchSubscriptionState(tx, branchId, now);

    const running = state.current?.billingCycle === "TRIAL" ? state.current : null;
    const reopenable =
      !state.current &&
      !state.pending &&
      !state.pastDue &&
      !state.upcoming &&
      state.latest?.billingCycle === "TRIAL" &&
      state.latest.status === "EXPIRED"
        ? state.latest
        : null;
    const trial = running ?? reopenable;

    if (!trial) {
      throw new ConflictError("This branch has no trial to extend");
    }

    const endsAt = new Date((running ? trial.endsAt : now).getTime() + body.days * DAY_MS);
    const totalDays = Math.ceil((endsAt.getTime() - trial.startsAt.getTime()) / DAY_MS);

    if (totalDays > TRIAL_MAX_TOTAL_DAYS) {
      const usedUntil = running ? trial.endsAt : now;
      const allowed = Math.floor(
        (trial.startsAt.getTime() + TRIAL_MAX_TOTAL_DAYS * DAY_MS - usedUntil.getTime()) / DAY_MS
      );

      throw new BadRequestError(
        `A trial can last at most ${TRIAL_MAX_TOTAL_DAYS} days in total. ` +
          (allowed > 0 ? `You can add at most ${allowed} more day(s)` : "This trial cannot be extended")
      );
    }

    const subscription = await tx.subscription.update({
      where: { id: trial.id },
      data: { status: "TRIAL", endsAt },
    });

    await tx.branch.updateMany({
      where: { id: branchId, status: "INACTIVE" },
      data: { status: "ACTIVE" },
    });

    return { subscription, reopened: !running, previousEndsAt: trial.endsAt, totalDays };
  });

  return { branch, ...result, addedDays: body.days };
};

// NOW: end everything at once (current period, prepaid renewal, pending
// rows) and deactivate the branch. No refund is made here.
// PERIOD_END: keep access until the period ends, then the job closes it.
export const cancelSubscription = async (branchId: string, body: CancelSubscriptionBody) => {
  const branch = await getBranchOrThrow(prisma, branchId);

  const result = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const { current, upcoming, pending, pastDue } = await findBranchSubscriptionState(tx, branchId, now);

    if (body.when === "PERIOD_END") {
      if (!current) {
        throw new ConflictError(
          pastDue
            ? "The period has already ended and is waiting for payment. Cancel NOW to stop the grace period"
            : "This branch has no running subscription"
        );
      }

      if (current.billingCycle === "TRIAL") {
        throw new BadRequestError(
          `A trial ends by itself on ${current.endsAt.toISOString()}. Cancel NOW to end it early`
        );
      }

      if (upcoming) {
        throw new ConflictError("The next period is already paid. Cancel NOW to stop it");
      }

      if (current.cancelAtPeriodEnd) {
        throw new ConflictError("This subscription is already set to end at period end");
      }

      const subscription = await tx.subscription.update({
        where: { id: current.id },
        data: {
          cancelAtPeriodEnd: true,
          cancelReason: body.reason,
          scheduledPlanId: null,
          scheduledBillingCycle: null,
        },
      });

      return { when: body.when, endsAt: current.endsAt, cancelled: [subscription.id] };
    }

    const targets = [current, upcoming, pending, pastDue].filter((item) => item !== null);

    if (targets.length === 0) {
      throw new ConflictError("This branch has nothing to cancel");
    }

    for (const target of targets) {
      await tx.subscription.update({
        where: { id: target.id },
        data: {
          status: "CANCELLED",
          cancelledAt: now,
          cancelReason: body.reason,
          // A running period stops now; a future or unpaid one never started.
          ...(target === current && { endsAt: now }),
          ...(target === pastDue && { graceEndsAt: now }),
          scheduledPlanId: null,
          scheduledBillingCycle: null,
          cancelAtPeriodEnd: false,
        },
      });
    }

    if (pending) {
      await tx.subscriptionPayment.updateMany({
        where: { subscriptionId: pending.id, status: "PENDING" },
        data: { status: "FAILED", notes: "Subscription cancelled" },
      });
    }

    await tx.branch.updateMany({
      where: { id: branchId, status: "ACTIVE" },
      data: { status: "INACTIVE" },
    });

    return { when: body.when, endsAt: now, cancelled: targets.map((target) => target.id) };
  });

  return { branch, ...result };
};

export const resumeSubscription = async (branchId: string) => {
  const branch = await getBranchOrThrow(prisma, branchId);
  const { current } = await findBranchSubscriptionState(prisma, branchId, new Date());

  if (!current?.cancelAtPeriodEnd) {
    throw new ConflictError("This subscription is not set to end at period end");
  }

  const subscription = await prisma.subscription.update({
    where: { id: current.id },
    data: { cancelAtPeriodEnd: false, cancelReason: null },
  });

  return { branch, subscription };
};
