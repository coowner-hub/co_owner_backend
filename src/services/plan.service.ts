import {
  countPlanSubscriptions,
  createPlanRecord,
  deletePlanRecord,
  findPlanById,
  findPlans,
  findPlanUsage,
  findTrialSettings,
  saveTrialSettings,
  updatePlanRecord,
  type PlanRecord,
  type PlanUsage,
} from "../repositories/plan.repository.js";
import type {
  CreatePlanBody,
  PlanListQuery,
  TrialSettingsBody,
  UpdatePlanBody,
} from "../schemas/plan.schema.js";
import type { AuditChanges } from "./audit-log.service.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { Prisma } from "../../generated/prisma/client.js";

const NO_USAGE: PlanUsage = { branches: 0, tenants: 0 };

const isUniqueConstraintError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === "P2002";

const formatPlan = (plan: PlanRecord, usage: PlanUsage, trialPlanId: string | null) => ({
  ...plan,
  usage,
  // true when new tenants' free trial runs on this plan
  isTrialPlan: plan.id === trialPlanId,
});

const getActiveTrialPlanId = async () => {
  const settings = await findTrialSettings();
  return settings.isEnabled ? settings.planId : null;
};

const getPlanOrThrow = async (planId: string) => {
  const plan = await findPlanById(planId);

  if (!plan) {
    throw new NotFoundError("Plan not found");
  }

  return plan;
};

export const listPlans = async (query: PlanListQuery) => {
  const [plans, usage, trialPlanId] = await Promise.all([
    findPlans(query.includeArchived ?? false),
    findPlanUsage(),
    getActiveTrialPlanId(),
  ]);

  return plans.map((plan) => formatPlan(plan, usage.get(plan.id) ?? NO_USAGE, trialPlanId));
};

export const getPlan = async (planId: string) => {
  const [plan, usage, trialPlanId] = await Promise.all([
    getPlanOrThrow(planId),
    findPlanUsage(),
    getActiveTrialPlanId(),
  ]);

  return formatPlan(plan, usage.get(plan.id) ?? NO_USAGE, trialPlanId);
};

const toDecimal = (value: number | null | undefined) =>
  value === null || value === undefined ? value : new Prisma.Decimal(value);

export const createPlan = async (body: CreatePlanBody) => {
  try {
    const plan = await createPlanRecord({
      ...body,
      monthlyPrice: new Prisma.Decimal(body.monthlyPrice),
      yearlyPrice: toDecimal(body.yearlyPrice),
      features: body.features,
    });

    return formatPlan(plan, NO_USAGE, await getActiveTrialPlanId());
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError(`A plan with code ${body.code} already exists`);
    }

    throw error;
  }
};

// Comparable form of a plan field, for the audit diff.
const comparable = (value: unknown): unknown => {
  if (value instanceof Prisma.Decimal) return value.toString();
  if (Array.isArray(value) || (value !== null && typeof value === "object")) {
    return JSON.stringify(value);
  }
  return value;
};

const diffPlans = (before: PlanRecord, after: PlanRecord, fields: string[]): AuditChanges => {
  const changes: AuditChanges = {};

  for (const field of fields) {
    const from = before[field as keyof PlanRecord];
    const to = after[field as keyof PlanRecord];

    if (comparable(from) !== comparable(to)) {
      changes[field] = { from: comparable(from), to: comparable(to) };
    }
  }

  return changes;
};

// Price changes apply to new subscriptions only: existing ones keep the
// price and limits they bought (snapshot on Subscription).
export const updatePlan = async (planId: string, body: UpdatePlanBody) => {
  const before = await getPlanOrThrow(planId);

  const after = await updatePlanRecord(planId, {
    ...body,
    monthlyPrice:
      body.monthlyPrice === undefined ? undefined : new Prisma.Decimal(body.monthlyPrice),
    yearlyPrice: toDecimal(body.yearlyPrice),
    features: body.features,
  });

  const changes = diffPlans(
    before,
    after,
    Object.keys(body).filter((key) => body[key as keyof UpdatePlanBody] !== undefined)
  );

  return { plan: await getPlan(planId), before, changes };
};

// Archived plans keep their existing subscriptions but cannot be chosen for new ones.
export const archivePlan = async (planId: string) => {
  const plan = await getPlanOrThrow(planId);

  if (!plan.isActive) {
    throw new ConflictError("Plan is already archived");
  }

  const trialPlanId = await getActiveTrialPlanId();

  if (trialPlanId === planId) {
    throw new ConflictError(
      "This plan is used for the free trial. Change the trial plan or disable the trial first"
    );
  }

  await updatePlanRecord(planId, { isActive: false, isPopular: false });

  return getPlan(planId);
};

export const restorePlan = async (planId: string) => {
  const plan = await getPlanOrThrow(planId);

  if (plan.isActive) {
    throw new ConflictError("Plan is not archived");
  }

  await updatePlanRecord(planId, { isActive: true });

  return getPlan(planId);
};

// Only a plan that was never used can be deleted; otherwise archive it.
export const deletePlan = async (planId: string) => {
  const plan = await getPlanOrThrow(planId);

  if ((await countPlanSubscriptions(planId)) > 0) {
    throw new ConflictError(
      "This plan has subscriptions and cannot be deleted. Archive it instead"
    );
  }

  const settings = await findTrialSettings();

  if (settings.planId === planId) {
    throw new ConflictError("This plan is set as the free-trial plan. Change the trial plan first");
  }

  await deletePlanRecord(planId);

  return plan;
};

// ---- Free trial ----

export const getTrialSettings = async () => findTrialSettings();

export const updateTrialSettings = async (body: TrialSettingsBody) => {
  if (body.planId !== null) {
    const plan = await findPlanById(body.planId);

    if (!plan) {
      throw new NotFoundError("Plan not found");
    }

    if (!plan.isActive) {
      throw new BadRequestError("An archived plan cannot be used for the free trial");
    }
  }

  const before = await findTrialSettings();
  const after = await saveTrialSettings(body);

  const changes: AuditChanges = {};
  for (const field of ["isEnabled", "trialDays", "planId"] as const) {
    if (before[field] !== after[field]) {
      changes[field] = { from: before[field], to: after[field] };
    }
  }

  const summary = after.isEnabled
    ? `Trial on: ${after.trialDays} days on ${after.plan?.name ?? "?"}`
    : "Trial off";

  return { settings: after, changes, summary };
};
