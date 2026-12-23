import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { BillingCycle, SubscriptionStatus } from "../../generated/prisma/client.js";
import { PAID_PAYMENT_STATUSES } from "../repositories/invoice.repository.js";
import { accessSubscriptionWhere, inGraceWhere, liveSubscriptionWhere } from "../repositories/subscription.repository.js";
import type { AtRiskQuery, DashboardRange, DashboardSummaryQuery, MrrMovementQuery } from "../schemas/dashboard.schema.js";
import { istMonthStart } from "../utils/billing-tax.js";
import { getPagination, getPaginationMeta } from "../utils/pagination.js";

// Platform dashboard. MRR is monthly recurring revenue before tax: each paid
// period counts as price per month (yearly = price / 12). Past MRR is rebuilt
// from the subscription rows (each period is its own row), so trends need no
// stored snapshots.

const DAY_MS = 24 * 60 * 60 * 1000;
const ZERO = new Prisma.Decimal(0);
const money = (value: Prisma.Decimal) => value.toDecimalPlaces(2).toFixed(2);

const RANGE_DAYS: Record<DashboardRange, number> = { "7d": 7, "30d": 30, "90d": 90, "12m": 365 };

const liveTenant = { deletedAt: null, role: "ADMIN" } satisfies Prisma.UserWhereInput;
const liveBranch = { deletedAt: null, admin: { is: liveTenant } } satisfies Prisma.BranchWhereInput;

// Paid periods that may have counted for MRR at some point after `since`.
const COUNTED_STATUSES: SubscriptionStatus[] = ["ACTIVE", "PAST_DUE", "EXPIRED", "CANCELLED", "SUSPENDED"];

const findPaidPeriods = (since: Date) =>
  prisma.subscription.findMany({
    where: {
      billingCycle: { in: ["MONTHLY", "YEARLY"] },
      status: { in: COUNTED_STATUSES },
      pricePaid: { gt: 0 },
      endsAt: { gt: since },
      // Deleted tenants stay in: their periods were ended at deletion, so
      // past MRR and churn still see them.
    },
    select: {
      branchId: true,
      planId: true,
      pricePaid: true,
      billingCycle: true,
      startsAt: true,
      endsAt: true,
      status: true,
      branch: { select: { adminId: true, admin: { select: { adminProfile: { select: { industryId: true } } } } } },
    },
  });

type PaidPeriod = Awaited<ReturnType<typeof findPaidPeriods>>[number];

const perMonth = (price: Prisma.Decimal, cycle: BillingCycle) => (cycle === "YEARLY" ? price.div(12) : price);

// A period counts at `t` while it runs. Rows still ACTIVE count up to now.
const runsAt = (row: PaidPeriod, t: Date) => row.startsAt <= t && t < row.endsAt;

const mrrByBranchAt = (rows: PaidPeriod[], t: Date) => {
  const map = new Map<string, Prisma.Decimal>();
  for (const row of rows) {
    if (!runsAt(row, t)) continue;
    map.set(row.branchId, (map.get(row.branchId) ?? ZERO).add(perMonth(row.pricePaid, row.billingCycle)));
  }
  return map;
};

const total = (map: Map<string, Prisma.Decimal>) => [...map.values()].reduce((sum, value) => sum.add(value), ZERO);

const change = (now: number, before: number) => ({
  previous: before,
  change: now - before,
  changePercent: before ? Number((((now - before) / before) * 100).toFixed(1)) : null,
});

// Tenants with a running period, trial or grace at time t.
const tenantsWithAccessAt = async (t: Date) => {
  const rows = await prisma.subscription.findMany({
    where: {
      status: { in: ["ACTIVE", "TRIAL", "PAST_DUE", "EXPIRED", "CANCELLED", "SUSPENDED"] },
      startsAt: { lte: t },
      OR: [{ endsAt: { gt: t } }, { graceEndsAt: { gt: t } }],
    },
    select: { branch: { select: { adminId: true } } },
  });
  return new Set(rows.map((row) => row.branch.adminId));
};

export const getDashboardSummary = async (query: DashboardSummaryQuery) => {
  const now = new Date();
  const start = new Date(now.getTime() - RANGE_DAYS[query.range] * DAY_MS);

  const [periods, accessNow, accessThen, newTenants, newTenantsBefore, trialsNow, pastDueBranches, collected, refunded, endedTrials] =
    await Promise.all([
      findPaidPeriods(start),
      prisma.subscription.findMany({
        where: { ...accessSubscriptionWhere(now), branch: { ...liveBranch, admin: { is: { ...liveTenant, status: "ACTIVE" } } } },
        select: { branch: { select: { adminId: true } } },
      }),
      tenantsWithAccessAt(start),
      prisma.user.count({ where: { ...liveTenant, createdAt: { gte: start } } }),
      prisma.user.count({
        where: { ...liveTenant, createdAt: { gte: new Date(start.getTime() - (now.getTime() - start.getTime())), lt: start } },
      }),
      prisma.subscription.count({ where: { ...liveSubscriptionWhere(now), status: "TRIAL", branch: liveBranch } }),
      prisma.subscription.count({ where: { ...inGraceWhere(now), branch: liveBranch } }),
      prisma.subscriptionPayment.aggregate({
        where: { status: { in: [...PAID_PAYMENT_STATUSES] }, paidAt: { gte: start } },
        _sum: { amount: true, taxAmount: true },
        _count: true,
      }),
      prisma.paymentRefund.aggregate({ where: { refundedAt: { gte: start } }, _sum: { amount: true } }),
      prisma.subscription.findMany({
        where: { billingCycle: "TRIAL", endsAt: { gte: start, lte: now }, branch: liveBranch },
        select: { branchId: true, startsAt: true },
      }),
    ]);

  const mrrNow = mrrByBranchAt(periods, now);
  const mrrThen = mrrByBranchAt(periods, start);
  const mrr = total(mrrNow);
  const mrrBefore = total(mrrThen);

  const activeTenants = new Set(accessNow.map((row) => row.branch.adminId));
  const payingTenants = new Set(
    periods.filter((row) => runsAt(row, now) && row.status === "ACTIVE").map((row) => row.branch.adminId)
  );
  const churnedTenants = [...accessThen].filter((id) => !activeTenants.has(id)).length;

  // Trials that ended in the range and were followed by a paid period.
  let converted = 0;
  if (endedTrials.length) {
    const paidAfter = await prisma.subscription.findMany({
      where: {
        branchId: { in: endedTrials.map((t) => t.branchId) },
        billingCycle: { in: ["MONTHLY", "YEARLY"] },
        status: { not: "PENDING" },
      },
      select: { branchId: true, startsAt: true },
    });
    converted = endedTrials.filter((trial) =>
      paidAfter.some((paid) => paid.branchId === trial.branchId && paid.startsAt >= trial.startsAt)
    ).length;
  }

  const collectedAmount = collected._sum.amount ?? ZERO;
  const refundedAmount = refunded._sum.amount ?? ZERO;

  return {
    range: { key: query.range, from: start, to: now },
    currency: "INR",
    mrr: { value: money(mrr), ...change(mrr.toNumber(), mrrBefore.toNumber()), arr: money(mrr.mul(12)) },
    activeTenants: { value: activeTenants.size, ...change(activeTenants.size, accessThen.size) },
    payingTenants: payingTenants.size,
    payingBranches: [...mrrNow.keys()].length,
    arpa: payingTenants.size ? money(mrr.div(payingTenants.size)) : null, // average MRR per paying tenant
    newTenants: { value: newTenants, ...change(newTenants, newTenantsBefore) },
    churnedTenants: {
      value: churnedTenants,
      rate: accessThen.size ? Number(((churnedTenants / accessThen.size) * 100).toFixed(1)) : null,
    },
    trials: {
      active: trialsNow,
      endedInRange: endedTrials.length,
      converted,
      conversionRate: endedTrials.length ? Number(((converted / endedTrials.length) * 100).toFixed(1)) : null,
    },
    overdueBranches: pastDueBranches,
    revenue: {
      collected: money(collectedAmount),
      tax: money(collected._sum.taxAmount ?? ZERO),
      refunded: money(refundedAmount),
      net: money(collectedAmount.sub(refundedAmount)),
      payments: collected._count,
    },
  };
};

const monthKey = (date: Date) => {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
};

const previousMonthStart = (monthStart: Date) => istMonthStart(new Date(monthStart.getTime() - DAY_MS));

// For each month: MRR at its start and end, and what moved it.
// new: branches that had no MRR at the start; churn: branches that lost all
// of it; expansion / contraction: branches whose MRR went up / down.
export const getMrrMovement = async (query: MrrMovementQuery) => {
  const now = new Date();
  const starts: Date[] = [istMonthStart(now)];
  while (starts.length < query.months) starts.unshift(previousMonthStart(starts[0]!));

  const periods = await findPaidPeriods(starts[0]!);

  const months = starts.map((from, index) => {
    const to = index + 1 < starts.length ? starts[index + 1]! : now;
    const before = mrrByBranchAt(periods, from);
    const after = mrrByBranchAt(periods, to);
    let added = ZERO;
    let expansion = ZERO;
    let contraction = ZERO;
    let churn = ZERO;

    for (const branchId of new Set([...before.keys(), ...after.keys()])) {
      const a = before.get(branchId) ?? ZERO;
      const b = after.get(branchId) ?? ZERO;
      if (a.isZero() && b.greaterThan(0)) added = added.add(b);
      else if (a.greaterThan(0) && b.isZero()) churn = churn.add(a);
      else if (b.greaterThan(a)) expansion = expansion.add(b.sub(a));
      else if (b.lessThan(a)) contraction = contraction.add(a.sub(b));
    }

    const startMrr = total(before);
    const endMrr = total(after);

    return {
      month: monthKey(from),
      from,
      to,
      partial: to === now,
      startMrr: money(startMrr),
      new: money(added),
      expansion: money(expansion),
      contraction: money(contraction),
      churn: money(churn),
      endMrr: money(endMrr),
      net: money(endMrr.sub(startMrr)),
    };
  });

  return { currency: "INR", months };
};

export const getRevenueByIndustry = async () => {
  const now = new Date();
  const [periods, industries, access] = await Promise.all([
    findPaidPeriods(now),
    prisma.industry.findMany({ select: { id: true, code: true, name: true, isActive: true } }),
    prisma.subscription.findMany({
      where: { ...accessSubscriptionWhere(now), branch: liveBranch },
      select: { branch: { select: { adminId: true, admin: { select: { adminProfile: { select: { industryId: true } } } } } } },
    }),
  ]);

  const stats = new Map<string, { mrr: Prisma.Decimal; tenants: Set<string>; payingBranches: number }>();
  const entry = (id: string) => {
    let value = stats.get(id);
    if (!value) stats.set(id, (value = { mrr: ZERO, tenants: new Set(), payingBranches: 0 }));
    return value;
  };

  for (const row of periods) {
    if (!runsAt(row, now) || row.status !== "ACTIVE") continue;
    const industryId = row.branch.admin.adminProfile?.industryId ?? "UNKNOWN";
    const value = entry(industryId);
    value.mrr = value.mrr.add(perMonth(row.pricePaid, row.billingCycle));
    value.payingBranches++;
  }

  for (const row of access) entry(row.branch.admin.adminProfile?.industryId ?? "UNKNOWN").tenants.add(row.branch.adminId);

  const totalMrr = [...stats.values()].reduce((sum, value) => sum.add(value.mrr), ZERO);

  return {
    currency: "INR",
    totalMrr: money(totalMrr),
    industries: industries
      .map((industry) => {
        const value = stats.get(industry.id);
        const mrr = value?.mrr ?? ZERO;
        return {
          industry,
          mrr: money(mrr),
          share: totalMrr.isZero() ? 0 : Number(mrr.div(totalMrr).mul(100).toFixed(1)),
          activeTenants: value?.tenants.size ?? 0,
          payingBranches: value?.payingBranches ?? 0,
        };
      })
      .sort((a, b) => Number(b.mrr) - Number(a.mrr) || b.activeTenants - a.activeTenants),
  };
};

export const getTenantsByPlan = async () => {
  const now = new Date();
  const [rows, plans] = await Promise.all([
    prisma.subscription.findMany({
      where: { ...accessSubscriptionWhere(now), branch: liveBranch },
      select: { planId: true, status: true, billingCycle: true, pricePaid: true, branch: { select: { adminId: true } } },
    }),
    prisma.plan.findMany({ select: { id: true, code: true, name: true, isActive: true, sortOrder: true }, orderBy: { sortOrder: "asc" } }),
  ]);

  return {
    currency: "INR",
    plans: plans.map((plan) => {
      const mine = rows.filter((row) => row.planId === plan.id);
      const paid = mine.filter((row) => row.status === "ACTIVE");
      return {
        plan,
        tenants: new Set(mine.map((row) => row.branch.adminId)).size,
        branches: mine.length,
        trialBranches: mine.filter((row) => row.status === "TRIAL").length,
        pastDueBranches: mine.filter((row) => row.status === "PAST_DUE").length,
        monthlyBranches: paid.filter((row) => row.billingCycle === "MONTHLY").length,
        yearlyBranches: paid.filter((row) => row.billingCycle === "YEARLY").length,
        mrr: money(paid.reduce((sum, row) => sum.add(perMonth(row.pricePaid, row.billingCycle)), ZERO)),
      };
    }),
  };
};

// ---- At risk ----

const RISK_WEIGHT = {
  PAST_DUE: 40,
  RECENTLY_EXPIRED: 35,
  AUTOPAY_FAILING: 30,
  TRIAL_ENDING: 25,
  INACTIVE_OWNER: 20,
  SUPPORT_ISSUES: 15,
  MESSAGE_FAILURES: 10,
} as const;

type RiskReason = keyof typeof RISK_WEIGHT;

// Tenants that may be about to leave, with the reasons. Score 0-100.
export const getAtRiskTenants = async (query: AtRiskQuery) => {
  const now = new Date();
  const in3Days = new Date(now.getTime() + 3 * DAY_MS);
  const ago7 = new Date(now.getTime() - 7 * DAY_MS);
  const ago14 = new Date(now.getTime() - 14 * DAY_MS);
  const activeTenant = { ...liveTenant, status: "ACTIVE" } as const;
  const branchOfActive = { deletedAt: null, admin: { is: activeTenant } } satisfies Prisma.BranchWhereInput;

  const [pastDue, trials, expired, inactive, autopay, tickets, messages] = await Promise.all([
    prisma.subscription.findMany({
      where: { ...inGraceWhere(now), branch: branchOfActive },
      select: { graceEndsAt: true, branch: { select: { adminId: true, name: true } } },
    }),
    prisma.subscription.findMany({
      where: {
        ...liveSubscriptionWhere(now),
        status: "TRIAL",
        endsAt: { lte: in3Days },
        branch: { ...branchOfActive, subscriptions: { none: { status: { in: ["PENDING"] } } } },
        nextSubscriptions: { none: {} },
      },
      select: { endsAt: true, branch: { select: { adminId: true, name: true } } },
    }),
    prisma.subscription.findMany({
      where: {
        status: "EXPIRED",
        OR: [{ graceEndsAt: { gte: ago14, lte: now } }, { graceEndsAt: null, endsAt: { gte: ago14, lte: now } }],
        branch: { ...branchOfActive, subscriptions: { none: accessSubscriptionWhere(now) } },
      },
      select: { branch: { select: { adminId: true, name: true } } },
    }),
    prisma.user.findMany({
      where: {
        ...activeTenant,
        createdAt: { lte: ago7 },
        OR: [{ lastActiveAt: null }, { lastActiveAt: { lte: ago14 } }],
      },
      select: { id: true, lastActiveAt: true },
    }),
    prisma.autopayMandate.findMany({
      where: { status: { in: ["PENDING", "HALTED"] }, branch: branchOfActive },
      select: { status: true, branch: { select: { adminId: true, name: true } } },
    }),
    prisma.supportTicket.findMany({
      where: {
        status: { in: ["OPEN", "IN_PROGRESS", "WAITING_ON_CUSTOMER"] },
        admin: activeTenant,
        OR: [{ priority: { in: ["HIGH", "URGENT"] } }, { firstRespondedAt: null, slaDueAt: { lte: now } }],
      },
      select: { adminId: true, number: true },
    }),
    prisma.messageLog.groupBy({
      by: ["adminId", "status"],
      where: { createdAt: { gte: ago7 }, adminId: { not: null } },
      _count: { _all: true },
    }),
  ]);

  const risks = new Map<string, Map<RiskReason, string[]>>();
  const add = (adminId: string, reason: RiskReason, detail: string) => {
    let reasons = risks.get(adminId);
    if (!reasons) risks.set(adminId, (reasons = new Map()));
    reasons.set(reason, [...(reasons.get(reason) ?? []), detail]);
  };

  for (const row of pastDue) add(row.branch.adminId, "PAST_DUE", `${row.branch.name}: overdue, grace ends ${row.graceEndsAt?.toISOString()}`);
  for (const row of trials) add(row.branch.adminId, "TRIAL_ENDING", `${row.branch.name}: trial ends ${row.endsAt.toISOString()}`);
  for (const row of expired) add(row.branch.adminId, "RECENTLY_EXPIRED", `${row.branch.name}: inactive after expiry`);
  for (const row of inactive) {
    add(row.id, "INACTIVE_OWNER", row.lastActiveAt ? `Owner last active ${row.lastActiveAt.toISOString()}` : "Owner has never used the app");
  }
  for (const row of autopay) add(row.branch.adminId, "AUTOPAY_FAILING", `${row.branch.name}: autopay ${row.status.toLowerCase()}`);
  for (const row of tickets) add(row.adminId, "SUPPORT_ISSUES", `Ticket #${row.number}`);

  const messageStats = new Map<string, { failed: number; total: number }>();
  for (const row of messages) {
    const value = messageStats.get(row.adminId!) ?? { failed: 0, total: 0 };
    value.total += row._count._all;
    if (row.status === "FAILED") value.failed += row._count._all;
    messageStats.set(row.adminId!, value);
  }
  for (const [adminId, value] of messageStats) {
    if (value.total >= 5 && value.failed / value.total >= 0.2) {
      add(adminId, "MESSAGE_FAILURES", `${value.failed} of ${value.total} WhatsApp messages failed this week`);
    }
  }

  let list = [...risks.entries()].map(([adminId, reasons]) => ({
    adminId,
    score: Math.min(100, [...reasons.keys()].reduce((sum, reason) => sum + RISK_WEIGHT[reason], 0)),
    reasons: [...reasons.entries()].map(([reason, details]) => ({ reason, details })),
  }));

  if (query.reason) list = list.filter((row) => row.reasons.some((r) => r.reason === query.reason));
  list.sort((a, b) => b.score - a.score);

  const { page, limit, skip } = getPagination(query);
  const slice = list.slice(skip, skip + limit);

  const [tenants, periods] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: slice.map((row) => row.adminId) } },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        lastActiveAt: true,
        adminProfile: { select: { businessName: true, industry: { select: { code: true, name: true } } } },
      },
    }),
    findPaidPeriods(now),
  ]);

  const byId = new Map(tenants.map((tenant) => [tenant.id, tenant]));
  const mrr = new Map<string, Prisma.Decimal>();
  for (const row of periods) {
    if (!runsAt(row, now) || row.status !== "ACTIVE") continue;
    mrr.set(row.branch.adminId, (mrr.get(row.branch.adminId) ?? ZERO).add(perMonth(row.pricePaid, row.billingCycle)));
  }

  return {
    items: slice.map((row) => ({
      tenant: byId.get(row.adminId) ?? { id: row.adminId },
      mrr: money(mrr.get(row.adminId) ?? ZERO),
      score: row.score,
      level: row.score >= 60 ? "HIGH" : row.score >= 30 ? "MEDIUM" : "LOW",
      reasons: row.reasons,
    })),
    meta: {
      ...getPaginationMeta(list.length, page, limit),
      byReason: Object.fromEntries(
        (Object.keys(RISK_WEIGHT) as RiskReason[]).map((reason) => [
          reason,
          [...risks.values()].filter((reasons) => reasons.has(reason)).length,
        ])
      ),
    },
  };
};
