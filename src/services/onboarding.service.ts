import logger from "../config/logger.js";
import prisma from "../config/db.js";
import type { Prisma } from "../../generated/prisma/client.js";
import type {
  NudgeBody,
  OnboardingPipelineQuery,
  OnboardingRange,
  OnboardingStage,
  OnboardingSummaryQuery,
} from "../schemas/dashboard.schema.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { getPagination, getPaginationMeta } from "../utils/pagination.js";
import { sendNoticeEmail } from "./email.service.js";
import { sendForPurpose } from "./messaging.service.js";

// Onboarding pipeline, worked out from what the tenant has done (nothing is
// stored by hand):
//   SIGNED_UP  created by staff
//   LOGGED_IN  changed the temporary password / logged in
//   SET_UP     added at least one service and one staff member (manager or employee)
//   FIRST_BILL made the first bill (a sale that is not a draft or void)
//   ACTIVE     ACTIVE_MIN_BILLS bills in total and one in the last 7 days
// "Stuck": not ACTIVE, and STUCK_DAYS since sign-up (STUCK_AFTER_BILL_DAYS
// once the first bill is made).

const DAY_MS = 24 * 60 * 60 * 1000;
export const ACTIVE_MIN_BILLS = 5;
export const STUCK_DAYS = 7;
export const STUCK_AFTER_BILL_DAYS = 14;
const NUDGE_COOLDOWN_MS = DAY_MS;

const STAGES: OnboardingStage[] = ["SIGNED_UP", "LOGGED_IN", "SET_UP", "FIRST_BILL", "ACTIVE"];

const RANGE_DAYS: Record<OnboardingRange, number | null> = { "30d": 30, "90d": 90, "12m": 365, all: null };

const NEXT_STEP: Record<OnboardingStage, string> = {
  SIGNED_UP: "Log in with the temporary password and set your own password",
  LOGGED_IN: "Add your services and your staff (a manager or employees)",
  SET_UP: "Create your first bill",
  FIRST_BILL: `Keep billing every day: ${ACTIVE_MIN_BILLS} bills make you an active user`,
  ACTIVE: "All set",
};

const countedSale = { status: { notIn: ["DRAFT", "VOID"] } } satisfies Prisma.SaleWhereInput;

const loadTenants = async (range: OnboardingRange, industry?: string, adminId?: string) => {
  const days = RANGE_DAYS[range];
  const now = new Date();

  const tenants = await prisma.user.findMany({
    where: {
      role: "ADMIN",
      deletedAt: null,
      ...(adminId && { id: adminId }),
      ...(days && !adminId && { createdAt: { gte: new Date(now.getTime() - days * DAY_MS) } }),
      ...(industry && { adminProfile: { is: { industry: { code: industry } } } }),
    },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      status: true,
      createdAt: true,
      mustChangePassword: true,
      lastLoginAt: true,
      lastActiveAt: true,
      adminProfile: { select: { businessName: true, industry: { select: { code: true, name: true } } } },
      ownedBranches: {
        where: { deletedAt: null },
        select: {
          id: true,
          managerId: true,
          _count: { select: { services: { where: { isActive: true } }, employees: { where: { deletedAt: null } } } },
        },
      },
      onboardingNudges: { select: { createdAt: true, status: true, channel: true }, orderBy: { createdAt: "desc" }, take: 1 },
    },
    orderBy: { createdAt: "desc" },
  });

  const branchIds = tenants.flatMap((tenant) => tenant.ownedBranches.map((branch) => branch.id));
  const [allSales, recentSales] = branchIds.length
    ? await Promise.all([
        prisma.sale.groupBy({
          by: ["branchId"],
          where: { ...countedSale, branchId: { in: branchIds } },
          _count: { _all: true },
          _min: { createdAt: true },
        }),
        prisma.sale.groupBy({
          by: ["branchId"],
          where: { ...countedSale, branchId: { in: branchIds }, createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) } },
          _count: { _all: true },
        }),
      ])
    : [[], []];

  const salesByBranch = new Map(allSales.map((row) => [row.branchId, row]));
  const recentByBranch = new Map(recentSales.map((row) => [row.branchId, row._count._all]));

  return tenants.map((tenant) => {
    const services = tenant.ownedBranches.reduce((sum, b) => sum + b._count.services, 0);
    const staff = tenant.ownedBranches.reduce((sum, b) => sum + b._count.employees + (b.managerId ? 1 : 0), 0);
    let bills = 0;
    let recentBills = 0;
    let firstBillAt: Date | null = null;

    for (const branch of tenant.ownedBranches) {
      const sales = salesByBranch.get(branch.id);
      if (sales) {
        bills += sales._count._all;
        const first = sales._min.createdAt;
        if (first && (!firstBillAt || first < firstBillAt)) firstBillAt = first;
      }
      recentBills += recentByBranch.get(branch.id) ?? 0;
    }

    const loggedIn = !tenant.mustChangePassword || tenant.lastLoginAt !== null;
    const setUp = services > 0 && staff > 0;

    const stage: OnboardingStage =
      bills >= ACTIVE_MIN_BILLS && recentBills > 0
        ? "ACTIVE"
        : firstBillAt
          ? "FIRST_BILL"
          : setUp
            ? "SET_UP"
            : loggedIn
              ? "LOGGED_IN"
              : "SIGNED_UP";

    const daysSinceSignup = Math.floor((now.getTime() - tenant.createdAt.getTime()) / DAY_MS);
    const stuck =
      stage !== "ACTIVE" &&
      (stage === "FIRST_BILL"
        ? (now.getTime() - firstBillAt!.getTime()) / DAY_MS >= STUCK_AFTER_BILL_DAYS
        : daysSinceSignup >= STUCK_DAYS);

    const { ownedBranches, onboardingNudges, ...profile } = tenant;

    return {
      tenant: profile,
      stage,
      stageIndex: STAGES.indexOf(stage),
      stuck,
      daysSinceSignup,
      nextStep: NEXT_STEP[stage],
      checklist: {
        loggedIn,
        servicesAdded: services,
        staffAdded: staff,
        branches: ownedBranches.length,
        firstBillAt,
        bills,
        billsLast7Days: recentBills,
      },
      daysToFirstBill: firstBillAt ? Math.max(0, Math.round((firstBillAt.getTime() - tenant.createdAt.getTime()) / DAY_MS)) : null,
      lastNudge: onboardingNudges[0] ?? null,
    };
  });
};

type OnboardingRow = Awaited<ReturnType<typeof loadTenants>>[number];

const median = (values: number[]) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

const stageCounts = (rows: OnboardingRow[]) =>
  Object.fromEntries(STAGES.map((stage) => [stage, rows.filter((row) => row.stage === stage).length]));

export const getOnboardingSummary = async (query: OnboardingSummaryQuery) => {
  const rows = await loadTenants(query.range, query.industry);
  const active = rows.filter((row) => row.stage === "ACTIVE").length;
  const billed = rows.filter((row) => row.daysToFirstBill !== null);

  return {
    range: query.range,
    signups: rows.length,
    byStage: stageCounts(rows),
    // Funnel: how many reached each stage or a later one.
    reached: Object.fromEntries(STAGES.map((stage, index) => [stage, rows.filter((row) => row.stageIndex >= index).length])),
    activationRate: rows.length ? Number(((active / rows.length) * 100).toFixed(1)) : null,
    firstBillRate: rows.length ? Number(((billed.length / rows.length) * 100).toFixed(1)) : null,
    medianDaysToFirstBill: median(billed.map((row) => row.daysToFirstBill!)),
    stuck: rows.filter((row) => row.stuck).length,
    rules: { activeMinBills: ACTIVE_MIN_BILLS, stuckDays: STUCK_DAYS, stuckAfterBillDays: STUCK_AFTER_BILL_DAYS },
  };
};

export const getOnboardingPipeline = async (query: OnboardingPipelineQuery) => {
  let rows = await loadTenants(query.range, query.industry);
  const columns = { ...stageCounts(rows), STUCK: rows.filter((row) => row.stuck).length };

  if (query.stage) rows = rows.filter((row) => row.stage === query.stage);
  if (query.stuck !== undefined) rows = rows.filter((row) => row.stuck === query.stuck);
  if (query.search) {
    const needle = query.search.toLowerCase();
    rows = rows.filter((row) =>
      [row.tenant.name, row.tenant.email, row.tenant.adminProfile?.businessName ?? ""].some((value) =>
        value.toLowerCase().includes(needle)
      )
    );
  }

  // Stuck tenants first, the longest waiting at the top.
  rows.sort((a, b) => Number(b.stuck) - Number(a.stuck) || b.daysSinceSignup - a.daysSinceSignup);

  const { page, limit, skip } = getPagination(query);
  return { items: rows.slice(skip, skip + limit), meta: { ...getPaginationMeta(rows.length, page, limit), columns } };
};

export const nudgeTenant = async (adminId: string, body: NudgeBody, actorId: string) => {
  const [row] = await loadTenants("all", undefined, adminId);
  if (!row) throw new NotFoundError("Tenant not found");
  if (row.tenant.status !== "ACTIVE") throw new ConflictError("The tenant is not active");
  if (row.stage === "ACTIVE") throw new ConflictError("This tenant is already active; no nudge needed");

  if (!body.force && row.lastNudge && Date.now() - row.lastNudge.createdAt.getTime() < NUDGE_COOLDOWN_MS) {
    throw new ConflictError("This tenant was nudged in the last 24 hours. Send with force: true to nudge again");
  }

  const businessName = row.tenant.adminProfile?.businessName ?? row.tenant.name;
  const results: { channel: "EMAIL" | "WHATSAPP"; status: "SENT" | "FAILED" | "SKIPPED"; recipient?: string; error?: string }[] = [];

  if (body.channel !== "WHATSAPP") {
    try {
      await sendNoticeEmail({
        to: row.tenant.email,
        subject: `Koowner: your next step for ${businessName}`,
        greetingName: row.tenant.name,
        paragraphs: [
          `Thanks for choosing Koowner for ${businessName}.`,
          `Your next step: ${row.nextStep}.`,
          ...(body.note ? [body.note] : []),
          "Need help? Reply to this e-mail or raise a ticket from the Help section of the app.",
        ],
      });
      results.push({ channel: "EMAIL", status: "SENT", recipient: row.tenant.email });
    } catch (error) {
      logger.error({ err: error, adminId }, "Onboarding nudge e-mail failed");
      results.push({ channel: "EMAIL", status: "FAILED", recipient: row.tenant.email, error: (error as Error).message.slice(0, 500) });
    }
  }

  if (body.channel !== "EMAIL") {
    const result = await sendForPurpose("ONBOARDING_NUDGE", {
      phone: row.tenant.phone,
      variables: [row.tenant.name, businessName, row.nextStep],
      adminId,
      sentById: actorId,
    });
    results.push(
      result.status === "SKIPPED"
        ? { channel: "WHATSAPP", status: "SKIPPED", error: result.reason }
        : { channel: "WHATSAPP", status: result.status, recipient: result.recipient, ...(result.status === "FAILED" && { error: result.error }) }
    );
  }

  for (const result of results) {
    if (result.status === "SKIPPED") continue;
    await prisma.onboardingNudge.create({
      data: {
        adminId,
        stage: row.stage,
        channel: result.channel,
        recipient: result.recipient ?? "",
        status: result.status,
        error: result.error ?? null,
        sentById: actorId,
      },
    });
  }

  return { tenant: row.tenant, stage: row.stage, nextStep: row.nextStep, results };
};
