import { handleCampaignLinkPaid } from "./campaign.service.js";
import logger from "../config/logger.js";
import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { AutopayMandate, AutopayStatus, BillingCycle } from "../../generated/prisma/client.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import {
  assertRazorpayConfigured,
  cancelGatewaySubscription,
  cancelPaymentLink,
  createPaymentLink,
  createPlan,
  createSubscription,
  razorpayConfigured,
  razorpayContact,
  toPaise,
} from "../integrations/razorpay.js";
import { taxForBranch } from "../repositories/billing-settings.repository.js";
import { issueInvoicesForSubscription } from "../repositories/invoice.repository.js";
import {
  activateSubscription,
  addBillingCycle,
  createSubscriptionForBranch,
  findBranchSubscriptionState,
  planPriceFor,
  resumeStart,
} from "../repositories/subscription.repository.js";
import type { AutopayListQuery, SetUpAutopayBody } from "../schemas/razorpay.schema.js";
import { recordAudit } from "./audit-log.service.js";
import { classifyChange } from "./super-admin.subscription.service.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { getPagination, getPaginationMeta } from "../utils/pagination.js";

// Razorpay: payment links for pending payments, and autopay (Razorpay
// subscriptions) for renewals. Razorpay tells us about payments through
// webhooks (see webhook.service.ts), which land here.

const DAY_MS = 24 * 60 * 60 * 1000;
const LINK_VALID_DAYS = 14;
const MANDATE_LINK_VALID_DAYS = 7;
const OPEN_MANDATE: AutopayStatus[] = ["CREATED", "AUTHENTICATED", "ACTIVE", "PENDING"];

export type EventOutcome = { status: "PROCESSED" | "IGNORED"; note?: string };

const ownerSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  status: true,
  adminProfile: { select: { businessName: true } },
} satisfies Prisma.UserSelect;

// ---- Payment links ----

export const createPaymentLinkForPayment = async (paymentId: string, notify: boolean) => {
  assertRazorpayConfigured();

  const payment = await prisma.subscriptionPayment.findUnique({
    where: { id: paymentId },
    include: {
      subscription: {
        include: { plan: true, branch: { select: { id: true, name: true, admin: { select: ownerSelect } } } },
      },
    },
  });

  if (!payment) throw new NotFoundError("Payment not found");
  if (payment.status !== "PENDING" || payment.subscription.status !== "PENDING") {
    throw new ConflictError("Only a pending payment of a pending subscription can be paid by link");
  }

  // One live link per payment: give back the one already made.
  if (payment.gateway === "razorpay" && payment.gatewayOrderId?.startsWith("plink_") && payment.gatewayLinkUrl) {
    return { payment, linkId: payment.gatewayOrderId, url: payment.gatewayLinkUrl, reused: true };
  }

  const { subscription } = payment;
  const owner = subscription.branch.admin;
  const link = await createPaymentLink({
    amount: toPaise(payment.amount),
    currency: payment.currency,
    description: `${subscription.plan.name} (${subscription.billingCycle.toLowerCase()}) for ${subscription.branch.name}`,
    referenceId: payment.id,
    customer: { name: owner.adminProfile?.businessName ?? owner.name, email: owner.email, contact: razorpayContact(owner.phone) },
    notify,
    expireBy: new Date(Date.now() + LINK_VALID_DAYS * DAY_MS),
    notes: { paymentId: payment.id, subscriptionId: subscription.id, branchId: subscription.branch.id },
  });

  await prisma.subscriptionPayment.update({
    where: { id: payment.id },
    data: { gateway: "razorpay", gatewayOrderId: link.id, gatewayLinkUrl: link.short_url },
  });

  return { payment, linkId: link.id, url: link.short_url, reused: false };
};

// Best effort: a rejected payment's link should stop working.
export const cancelPaymentLinkFor = async (payment: { id: string; gatewayOrderId: string | null }) => {
  if (!payment.gatewayOrderId?.startsWith("plink_") || !razorpayConfigured()) return;

  try {
    await cancelPaymentLink(payment.gatewayOrderId);
  } catch (error) {
    logger.warn({ err: error, paymentId: payment.id }, "Could not cancel the Razorpay payment link");
  }
};

interface RazorpayPaymentEntity {
  id: string;
  amount: number;
  currency?: string;
  status?: string;
  method?: string;
  subscription_id?: string;
  error_description?: string | null;
}

const handlePaymentLinkPaid = async (payload: Record<string, any>): Promise<EventOutcome> => {
  const link = payload.payment_link?.entity as { id: string; reference_id?: string } | undefined;
  const paid = payload.payment?.entity as RazorpayPaymentEntity | undefined;
  if (!link || !paid) return { status: "IGNORED", note: "No payment link or payment in the event" };

  const payment = await prisma.subscriptionPayment.findFirst({
    where: { OR: [{ gatewayOrderId: link.id }, ...(link.reference_id ? [{ id: link.reference_id }] : [])] },
  });

  if (!payment) {
    const campaign = await handleCampaignLinkPaid(link.id, paid);
    return campaign ?? { status: "IGNORED", note: `No payment for link ${link.id}` };
  }
  if (payment.gatewayPaymentId === paid.id) return { status: "IGNORED", note: "Already recorded" };

  if (payment.status !== "PENDING") {
    // Money arrived for a payment that was rejected or paid another way.
    throw new Error(
      `Payment ${payment.id} is ${payment.status} but was also paid through Razorpay (${paid.id}). Refund it by hand`
    );
  }

  if (paid.amount !== toPaise(payment.amount)) {
    throw new Error(`Paid ${paid.amount} paise, expected ${toPaise(payment.amount)} for payment ${payment.id}`);
  }

  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.subscriptionPayment.update({
      where: { id: payment.id },
      data: {
        status: "SUCCESS",
        method: "RAZORPAY",
        gateway: "razorpay",
        gatewayPaymentId: paid.id,
        gatewayResponse: paid as unknown as Prisma.InputJsonValue,
        referenceNo: payment.referenceNo ?? paid.id,
        paidAt: now,
        verifiedAt: now,
      },
    });

    const subscription = await tx.subscription.findUniqueOrThrow({ where: { id: payment.subscriptionId } });

    if (subscription.status === "PENDING") await activateSubscription(tx, subscription.id, now);
    else await issueInvoicesForSubscription(tx, subscription.id);
  });

  await recordAudit(
    { actorId: null },
    {
      action: AuditAction.PAYMENT_VERIFIED,
      entity: AuditEntity.SUBSCRIPTION_PAYMENT,
      entityId: payment.id,
      summary: `Paid through Razorpay link (${paid.id})`,
      metadata: { gateway: "razorpay", razorpayPaymentId: paid.id, linkId: link.id },
    }
  );

  return { status: "PROCESSED" };
};

// ---- Autopay ----

const getBranchWithOwner = async (branchId: string) => {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, deletedAt: null, admin: { deletedAt: null } },
    select: { id: true, name: true, adminId: true, status: true, admin: { select: ownerSelect } },
  });

  if (!branch) throw new NotFoundError("Branch not found");
  return branch;
};

const findOpenMandate = (branchId: string) =>
  prisma.autopayMandate.findFirst({ where: { branchId, status: { in: OPEN_MANDATE } }, orderBy: { createdAt: "desc" } });

const totalCountFor = (cycle: BillingCycle) => (cycle === "YEARLY" ? 10 : 120);

const findOrCreateGatewayPlan = async (
  plan: { id: string; name: string; currency: string },
  cycle: "MONTHLY" | "YEARLY",
  amount: Prisma.Decimal
) => {
  const existing = await prisma.gatewayPlan.findUnique({
    where: { gateway_planId_billingCycle_amount: { gateway: "razorpay", planId: plan.id, billingCycle: cycle, amount } },
  });
  if (existing) return existing.gatewayPlanId;

  const created = await createPlan({
    period: cycle === "YEARLY" ? "yearly" : "monthly",
    name: `Koowner ${plan.name} (${cycle.toLowerCase()})`,
    amount: toPaise(amount),
    currency: plan.currency,
    notes: { planId: plan.id, billingCycle: cycle },
  });

  await prisma.gatewayPlan
    .create({ data: { planId: plan.id, billingCycle: cycle, amount, gatewayPlanId: created.id } })
    .catch(() => undefined); // created at the same time by another request: fine

  return created.id;
};

// Set up autopay for a branch. The tenant opens the returned link and
// authorises the mandate (UPI autopay, card or e-mandate). Each renewal is
// then charged by Razorpay and recorded through the webhook.
export const setUpAutopay = async (branchId: string, body: SetUpAutopayBody, actorId: string) => {
  assertRazorpayConfigured();

  const branch = await getBranchWithOwner(branchId);
  if (branch.admin.status !== "ACTIVE") throw new ConflictError("The tenant is not active");
  if (await findOpenMandate(branchId)) throw new ConflictError("This branch already has autopay. Cancel it first");

  const now = new Date();
  const state = await findBranchSubscriptionState(prisma, branchId, now);

  if (state.pending) {
    throw new ConflictError("A payment for this branch is waiting. Verify or reject it before setting up autopay");
  }

  const onTrialOrNothing = state.current?.billingCycle === "TRIAL" || (!state.current && !state.pastDue && !state.upcoming);
  let planId: string;
  let cycle: "MONTHLY" | "YEARLY";
  let firstChargeAt: Date | null;

  if (onTrialOrNothing) {
    if (!body.planCode || !body.billingCycle) {
      throw new BadRequestError("planCode and billingCycle are required: the branch has no paid plan to renew");
    }
    const plan = await prisma.plan.findFirst({ where: { code: body.planCode, isActive: true } });
    if (!plan) throw new NotFoundError(`Active plan ${body.planCode} not found`);
    planId = plan.id;
    cycle = body.billingCycle;
    firstChargeAt = state.current ? state.current.endsAt : null; // trial: charge when it ends
  } else {
    const base = state.upcoming ?? state.current ?? state.pastDue!;
    const source = state.upcoming ?? state.current;
    planId = source?.scheduledPlanId ?? base.planId;
    cycle = (source?.scheduledBillingCycle ?? base.billingCycle) as "MONTHLY" | "YEARLY";

    if (body.planCode || body.billingCycle) {
      const plan = body.planCode ? await prisma.plan.findFirst({ where: { code: body.planCode } }) : null;
      if ((plan && plan.id !== planId) || (body.billingCycle && body.billingCycle !== cycle)) {
        throw new BadRequestError(
          "Autopay renews the branch's current (or scheduled) plan. Change the plan first, then set up autopay"
        );
      }
    }

    // Next charge: when the last paid period ends; during grace, at once.
    firstChargeAt = state.upcoming ? state.upcoming.endsAt : state.current ? state.current.endsAt : null;
  }

  // Razorpay needs start_at in the future; very close means "charge now".
  if (firstChargeAt && firstChargeAt.getTime() - now.getTime() < 10 * 60 * 1000) firstChargeAt = null;

  const plan = await prisma.plan.findUniqueOrThrow({ where: { id: planId } });
  if (!plan.isActive) throw new ConflictError(`Plan ${plan.name} is archived. Change the plan first`);

  const baseAmount = planPriceFor(plan, cycle);
  if (baseAmount.isZero()) throw new BadRequestError("A free plan needs no autopay");

  const tax = await taxForBranch(prisma, branchId, baseAmount);
  const gatewayPlanId = await findOrCreateGatewayPlan(plan, cycle, tax.total);

  const gatewaySubscription = await createSubscription({
    planId: gatewayPlanId,
    totalCount: totalCountFor(cycle),
    startAt: firstChargeAt,
    expireBy: new Date(now.getTime() + MANDATE_LINK_VALID_DAYS * DAY_MS),
    notes: { branchId, adminId: branch.adminId, planId: plan.id, billingCycle: cycle },
    customer: { email: branch.admin.email, contact: razorpayContact(branch.admin.phone) },
  });

  const mandate = await prisma.autopayMandate.create({
    data: {
      branchId,
      planId: plan.id,
      billingCycle: cycle,
      baseAmount,
      amount: tax.total,
      currency: plan.currency,
      status: "CREATED",
      gatewayPlanId,
      gatewaySubscriptionId: gatewaySubscription.id,
      shortUrl: gatewaySubscription.short_url ?? null,
      startAt: firstChargeAt ?? now,
      createdById: actorId,
    },
  });

  return { branch, mandate: formatMandate({ ...mandate, plan }) };
};

const formatMandate = (mandate: AutopayMandate & { plan?: { id: string; code: string; name: string } }) => ({
  id: mandate.id,
  branchId: mandate.branchId,
  status: mandate.status,
  plan: mandate.plan ? { id: mandate.plan.id, code: mandate.plan.code, name: mandate.plan.name } : { id: mandate.planId },
  billingCycle: mandate.billingCycle,
  baseAmount: mandate.baseAmount,
  amount: mandate.amount,
  currency: mandate.currency,
  authorizationUrl: mandate.shortUrl,
  firstChargeAt: mandate.startAt,
  chargedCount: mandate.chargedCount,
  lastChargedAt: mandate.lastChargedAt,
  failureReason: mandate.failureReason,
  gatewaySubscriptionId: mandate.gatewaySubscriptionId,
  cancelledAt: mandate.cancelledAt,
  cancelReason: mandate.cancelReason,
  createdAt: mandate.createdAt,
});

const markMandateCancelled = (id: string, reason: string) =>
  prisma.autopayMandate.update({
    where: { id },
    data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason },
    include: { plan: { select: { id: true, code: true, name: true } } },
  });

export const cancelAutopay = async (branchId: string, reason: string) => {
  const branch = await getBranchWithOwner(branchId);
  const mandate = await findOpenMandate(branchId);
  if (!mandate) throw new NotFoundError("This branch has no active autopay");

  assertRazorpayConfigured();
  await cancelGatewaySubscription(mandate.gatewaySubscriptionId);

  await prisma.subscription.updateMany({ where: { branchId, autoRenew: true }, data: { autoRenew: false } });
  return { branch, mandate: formatMandate(await markMandateCancelled(mandate.id, reason)) };
};

// After a plan change, cancellation or tenant deletion the mandate would
// charge the wrong amount (or for nothing): cancel it. Best effort; the
// result says whether it worked.
export const retireAutopay = async (branchId: string, reason: string) => {
  const mandate = await findOpenMandate(branchId);
  if (!mandate) return null;

  try {
    if (razorpayConfigured()) await cancelGatewaySubscription(mandate.gatewaySubscriptionId);
    await markMandateCancelled(mandate.id, reason);
    await prisma.subscription.updateMany({ where: { branchId, autoRenew: true }, data: { autoRenew: false } });
    return { mandateId: mandate.id, cancelled: true as const };
  } catch (error) {
    logger.error({ err: error, mandateId: mandate.id }, "Could not cancel autopay after a change");
    await prisma.autopayMandate.update({
      where: { id: mandate.id },
      data: { failureReason: `Cancel failed after: ${reason}. Cancel it in the Razorpay dashboard` },
    });
    return { mandateId: mandate.id, cancelled: false as const, error: (error as Error).message };
  }
};

export const getBranchAutopay = async (branchId: string) => {
  const branch = await getBranchWithOwner(branchId);
  const mandates = await prisma.autopayMandate.findMany({
    where: { branchId },
    include: { plan: { select: { id: true, code: true, name: true } } },
    orderBy: { createdAt: "desc" },
    take: 20,
  });

  const current = mandates.find((mandate) => OPEN_MANDATE.includes(mandate.status)) ?? null;
  return {
    branch: { id: branch.id, name: branch.name, adminId: branch.adminId },
    razorpayConfigured: razorpayConfigured(),
    current: current && formatMandate(current),
    history: mandates.map(formatMandate),
  };
};

export const listAutopay = async (query: AutopayListQuery) => {
  const where: Prisma.AutopayMandateWhereInput = {
    ...(query.status && { status: query.status }),
    ...(query.branchId && { branchId: query.branchId }),
    ...(query.adminId && { branch: { adminId: query.adminId } }),
  };
  const { page, limit, skip } = getPagination(query);
  const [rows, total] = await Promise.all([
    prisma.autopayMandate.findMany({
      where,
      include: {
        plan: { select: { id: true, code: true, name: true } },
        branch: { select: { id: true, name: true, admin: { select: { id: true, name: true, adminProfile: { select: { businessName: true } } } } } },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.autopayMandate.count({ where }),
  ]);

  return {
    items: rows.map((row) => ({ ...formatMandate(row), branch: row.branch })),
    meta: getPaginationMeta(total, page, limit),
  };
};

// ---- Autopay webhooks ----

const GATEWAY_STATUS: Record<string, AutopayStatus> = {
  created: "CREATED",
  authenticated: "AUTHENTICATED",
  active: "ACTIVE",
  pending: "PENDING",
  halted: "HALTED",
  cancelled: "CANCELLED",
  completed: "COMPLETED",
  expired: "EXPIRED",
};

const recordAutopayCharge = async (mandate: AutopayMandate, paid: RazorpayPaymentEntity): Promise<EventOutcome> => {
  if (await prisma.subscriptionPayment.findUnique({ where: { gatewayPaymentId: paid.id } })) {
    return { status: "IGNORED", note: "Charge already recorded" };
  }

  const now = new Date();
  const cycle = mandate.billingCycle as "MONTHLY" | "YEARLY";
  const charged = new Prisma.Decimal(paid.amount).div(100);

  const result = await prisma.$transaction(async (tx) => {
    const state = await findBranchSubscriptionState(tx, mandate.branchId, now);

    // The charge pays for the period; a manual payment still waiting is dropped.
    if (state.pending) {
      await tx.subscriptionPayment.updateMany({
        where: { subscriptionId: state.pending.id, status: "PENDING" },
        data: { status: "FAILED", notes: "Replaced by an autopay charge" },
      });
      await tx.subscription.update({
        where: { id: state.pending.id },
        data: { status: "CANCELLED", cancelledAt: now, cancelReason: "Replaced by an autopay charge" },
      });
    }

    const base = state.upcoming ?? state.current ?? state.pastDue ?? state.latest;
    if (!base) throw new Error(`Branch ${mandate.branchId} has no subscription to renew`);

    const plan = await tx.plan.findUniqueOrThrow({ where: { id: mandate.planId } });
    const startsAt = state.upcoming
      ? state.upcoming.endsAt
      : state.current
        ? state.current.endsAt
        : resumeStart(state.pastDue, cycle, now);

    const { subscription, payment } = await createSubscriptionForBranch(
      tx,
      mandate.branchId,
      {
        plan,
        billingCycle: cycle,
        status: "PENDING",
        startsAt,
        endsAt: addBillingCycle(startsAt, cycle),
        price: mandate.baseAmount,
        payment: { status: "SUCCESS", method: "RAZORPAY", referenceNo: paid.id, amount: mandate.baseAmount },
        changeType: classifyChange(base, plan, cycle, mandate.baseAmount),
        previousSubscriptionId: base.id,
      },
      mandate.createdById
    );

    // Record what Razorpay actually charged (tax settings may have changed
    // since the mandate was set up), keeping the tax share.
    let amounts = {};
    if (payment && !payment.amount.equals(charged)) {
      const taxable = payment.amount.isZero()
        ? charged
        : charged.mul(payment.taxableAmount ?? payment.amount).div(payment.amount).toDecimalPlaces(2);
      amounts = { amount: charged, taxableAmount: taxable, taxAmount: charged.sub(taxable) };
    }

    await tx.subscriptionPayment.update({
      where: { id: payment!.id },
      data: {
        ...amounts,
        gateway: "razorpay",
        gatewayOrderId: mandate.gatewaySubscriptionId,
        gatewayPaymentId: paid.id,
        gatewayResponse: paid as unknown as Prisma.InputJsonValue,
        autopayMandateId: mandate.id,
        recordedById: null,
        verifiedById: null,
      },
    });

    const activated = await activateSubscription(tx, subscription.id, now);
    await tx.subscription.update({ where: { id: activated.id }, data: { autoRenew: true } });

    await tx.autopayMandate.update({
      where: { id: mandate.id },
      data: { status: "ACTIVE", chargedCount: { increment: 1 }, lastChargedAt: now, failureReason: null },
    });

    return { subscription: activated, paymentId: payment!.id, plan };
  });

  await recordAudit(
    { actorId: null },
    {
      action: AuditAction.SUBSCRIPTION_RENEWED,
      entity: AuditEntity.SUBSCRIPTION,
      entityId: result.subscription.id,
      branchId: mandate.branchId,
      summary: `${result.plan.name} renewed by autopay (${charged.toFixed(2)} ${mandate.currency})`,
      metadata: { autopayMandateId: mandate.id, razorpayPaymentId: paid.id, paymentId: result.paymentId },
    }
  );

  return { status: "PROCESSED" };
};

const handleSubscriptionEvent = async (event: string, payload: Record<string, any>): Promise<EventOutcome> => {
  const entity = payload.subscription?.entity as { id: string; status?: string } | undefined;
  if (!entity) return { status: "IGNORED", note: "No subscription in the event" };

  const mandate = await prisma.autopayMandate.findUnique({ where: { gatewaySubscriptionId: entity.id } });
  if (!mandate) return { status: "IGNORED", note: `Unknown subscription ${entity.id}` };

  if (event === "subscription.charged") {
    const paid = payload.payment?.entity as RazorpayPaymentEntity | undefined;
    if (!paid) return { status: "IGNORED", note: "No payment in the charge event" };
    return recordAutopayCharge(mandate, paid);
  }

  const status = entity.status ? GATEWAY_STATUS[entity.status] : undefined;
  if (!status || status === mandate.status) return { status: "IGNORED", note: "No status change" };

  // A cancelled mandate stays cancelled, whatever arrives late.
  if (mandate.status === "CANCELLED" && status !== "CANCELLED") return { status: "IGNORED", note: "Mandate cancelled" };

  const stopped = status === "HALTED" || status === "CANCELLED" || status === "COMPLETED" || status === "EXPIRED";

  await prisma.autopayMandate.update({
    where: { id: mandate.id },
    data: {
      status,
      ...(status === "PENDING" && { failureReason: "A charge failed; Razorpay is retrying" }),
      ...(status === "HALTED" && { failureReason: "All charge attempts failed" }),
      ...(status === "CANCELLED" && !mandate.cancelledAt && { cancelledAt: new Date(), cancelReason: "Cancelled in Razorpay" }),
    },
  });

  if (stopped) {
    await prisma.subscription.updateMany({ where: { branchId: mandate.branchId, autoRenew: true }, data: { autoRenew: false } });
  } else if (status === "AUTHENTICATED" || status === "ACTIVE") {
    await prisma.subscription.updateMany({
      where: { branchId: mandate.branchId, status: { in: ["ACTIVE", "TRIAL"] }, endsAt: { gt: new Date() } },
      data: { autoRenew: true },
    });
  }

  return { status: "PROCESSED" };
};

const handlePaymentFailed = async (payload: Record<string, any>): Promise<EventOutcome> => {
  const paid = payload.payment?.entity as RazorpayPaymentEntity | undefined;
  if (!paid?.subscription_id) return { status: "IGNORED", note: "Not an autopay charge" };

  const { count } = await prisma.autopayMandate.updateMany({
    where: { gatewaySubscriptionId: paid.subscription_id },
    data: { failureReason: (paid.error_description ?? "Charge failed").slice(0, 300) },
  });

  return count ? { status: "PROCESSED" } : { status: "IGNORED", note: "Unknown subscription" };
};

export const handleRazorpayEvent = async (payload: Record<string, any>): Promise<EventOutcome> => {
  const event = String(payload.event ?? "");
  const data = (payload.payload ?? {}) as Record<string, any>;

  if (event === "payment_link.paid") return handlePaymentLinkPaid(data);
  if (event.startsWith("subscription.")) return handleSubscriptionEvent(event, data);
  if (event === "payment.failed") return handlePaymentFailed(data);

  return { status: "IGNORED", note: `Event ${event} is not used` };
};
