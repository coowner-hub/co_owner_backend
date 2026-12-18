import { createHash } from "node:crypto";

import {
  createFlagRecord,
  deleteFlagOverride,
  findBranchFlagContext,
  findFlagById,
  findFlagOverride,
  findFlagOverrides,
  findFlags,
  findOverridesForTenant,
  findTenantForOverride,
  saveFlagOverride,
  saveFlagRule,
  updateFlagRecord,
  type FlagRecord,
} from "../repositories/feature-flag.repository.js";
import { findPlanById, findPlans } from "../repositories/plan.repository.js";
import { findIndustries, findIndustryById } from "../repositories/industry.repository.js";
import type {
  CreateFlagBody,
  FlagListQuery,
  FlagOverrideBody,
  FlagRolloutBody,
  FlagRuleBody,
  UpdateFlagBody,
} from "../schemas/feature-flag.schema.js";
import type { AuditChanges } from "./audit-log.service.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";

const isUniqueConstraintError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === "P2002";

type RuleFields = Pick<FlagRecord, "defaultEnabled" | "rules">;

// ---- Resolver ----

// Value of one matrix cell: the explicit rule, else the flag's default.
export const cellValue = (
  flag: RuleFields,
  scope: "PLAN" | "INDUSTRY",
  targetId: string
): { enabled: boolean; source: "RULE" | "DEFAULT" } => {
  const rule = flag.rules.find((item) =>
    scope === "PLAN"
      ? item.scope === "PLAN" && item.planId === targetId
      : item.scope === "INDUSTRY" && item.industryId === targetId
  );

  return rule
    ? { enabled: rule.enabled, source: "RULE" }
    : { enabled: flag.defaultEnabled, source: "DEFAULT" };
};

// Stable 0-99 bucket per (flag, tenant): the same tenant keeps its answer as
// the rollout grows, and different flags pick different tenants.
export const rolloutBucket = (flagKey: string, adminId: string): number =>
  createHash("sha256").update(`${flagKey}:${adminId}`).digest().readUInt32BE(0) % 100;

export type FlagDecisionReason =
  | "ARCHIVED"
  | "TENANT_OVERRIDE"
  | "NO_ACTIVE_SUBSCRIPTION"
  | "PLAN_DISABLED"
  | "INDUSTRY_DISABLED"
  | "OUTSIDE_ROLLOUT"
  | "ENABLED";

export interface FlagContext {
  adminId: string;
  planId: string | null; // plan of the current ACTIVE / TRIAL subscription
  industryId: string | null;
  override?: boolean; // tenant override, if any
}

// Order: archived -> tenant override -> plan AND industry -> rollout.
export const evaluateFlag = (
  flag: RuleFields & Pick<FlagRecord, "key" | "isActive" | "rolloutPercent">,
  context: FlagContext
): { enabled: boolean; reason: FlagDecisionReason } => {
  if (!flag.isActive) return { enabled: false, reason: "ARCHIVED" };

  if (context.override !== undefined) {
    return { enabled: context.override, reason: "TENANT_OVERRIDE" };
  }

  if (!context.planId) return { enabled: false, reason: "NO_ACTIVE_SUBSCRIPTION" };

  if (!cellValue(flag, "PLAN", context.planId).enabled) {
    return { enabled: false, reason: "PLAN_DISABLED" };
  }

  if (context.industryId && !cellValue(flag, "INDUSTRY", context.industryId).enabled) {
    return { enabled: false, reason: "INDUSTRY_DISABLED" };
  }

  if (rolloutBucket(flag.key, context.adminId) >= flag.rolloutPercent) {
    return { enabled: false, reason: "OUTSIDE_ROLLOUT" };
  }

  return { enabled: true, reason: "ENABLED" };
};

// ---- Formatting ----

const formatFlag = (
  flag: FlagRecord,
  plans: { id: string }[],
  industries: { id: string }[]
) => {
  const { rules, _count, ...rest } = flag;

  return {
    ...rest,
    overrideCount: _count.overrides,
    // Every cell of the matrix, keyed by plan / industry id.
    plans: Object.fromEntries(plans.map((plan) => [plan.id, cellValue(flag, "PLAN", plan.id)])),
    industries: Object.fromEntries(
      industries.map((industry) => [industry.id, cellValue(flag, "INDUSTRY", industry.id)])
    ),
  };
};

const getFlagOrThrow = async (flagId: string) => {
  const flag = await findFlagById(flagId);

  if (!flag) {
    throw new NotFoundError("Feature flag not found");
  }

  return flag;
};

const loadColumns = async (includeArchived: boolean) => {
  const [plans, industries] = await Promise.all([
    findPlans(includeArchived),
    findIndustries(includeArchived),
  ]);

  return {
    plans: plans.map(({ id, code, name, isActive }) => ({ id, code, name, isActive })),
    industries: industries.map(({ id, code, name, isActive }) => ({ id, code, name, isActive })),
  };
};

// The flag matrix: columns (plans, industries) and one row per flag.
export const getFlagMatrix = async (query: FlagListQuery) => {
  const includeArchived = query.includeArchived ?? false;
  const [columns, flags] = await Promise.all([loadColumns(includeArchived), findFlags(includeArchived)]);

  return {
    ...columns,
    flags: flags.map((flag) => formatFlag(flag, columns.plans, columns.industries)),
  };
};

export const getFlag = async (flagId: string) => {
  const [flag, columns] = await Promise.all([getFlagOrThrow(flagId), loadColumns(true)]);
  return formatFlag(flag, columns.plans, columns.industries);
};

export const createFlag = async (body: CreateFlagBody) => {
  try {
    const flag = await createFlagRecord(body);
    return getFlag(flag.id);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError(`A feature flag with key ${body.key} already exists`);
    }
    throw error;
  }
};

export const updateFlag = async (flagId: string, body: UpdateFlagBody) => {
  const before = await getFlagOrThrow(flagId);
  const after = await updateFlagRecord(flagId, body);

  const changes: AuditChanges = {};
  for (const field of ["name", "description", "defaultEnabled"] as const) {
    if (body[field] !== undefined && before[field] !== after[field]) {
      changes[field] = { from: before[field], to: after[field] };
    }
  }

  return { flag: await getFlag(flagId), changes };
};

const describeCell = (enabled: boolean | null) =>
  enabled === null ? "default" : enabled ? "on" : "off";

// Set one cell of the matrix.
export const setFlagRule = async (flagId: string, body: FlagRuleBody) => {
  const flag = await getFlagOrThrow(flagId);

  const target =
    body.scope === "PLAN" ? await findPlanById(body.targetId) : await findIndustryById(body.targetId);

  if (!target) {
    throw new BadRequestError(body.scope === "PLAN" ? "Plan not found" : "Industry not found");
  }

  const previous = flag.rules.find((rule) =>
    body.scope === "PLAN" ? rule.planId === body.targetId : rule.industryId === body.targetId
  );
  const from = previous ? previous.enabled : null;

  await saveFlagRule(flagId, body.scope, body.targetId, body.enabled);

  const scopeLabel = body.scope === "PLAN" ? "plan" : "industry";

  return {
    flag: await getFlag(flagId),
    changed: from !== body.enabled,
    summary: `${flag.key} on ${target.name} ${scopeLabel}: ${describeCell(from)} → ${describeCell(body.enabled)}`,
    changes: { [`${scopeLabel}:${target.code}`]: { from, to: body.enabled } } as AuditChanges,
  };
};

export const setFlagRollout = async (flagId: string, body: FlagRolloutBody) => {
  const before = await getFlagOrThrow(flagId);

  await updateFlagRecord(flagId, { rolloutPercent: body.rolloutPercent });

  return {
    flag: await getFlag(flagId),
    changed: before.rolloutPercent !== body.rolloutPercent,
    summary: `${before.key} rollout: ${before.rolloutPercent}% → ${body.rolloutPercent}%`,
    changes: { rolloutPercent: { from: before.rolloutPercent, to: body.rolloutPercent } } as AuditChanges,
  };
};

// Archived flags are off everywhere; rules and overrides are kept for restore.
export const archiveFlag = async (flagId: string) => {
  const flag = await getFlagOrThrow(flagId);

  if (!flag.isActive) throw new ConflictError("Feature flag is already archived");

  await updateFlagRecord(flagId, { isActive: false });
  return getFlag(flagId);
};

export const restoreFlag = async (flagId: string) => {
  const flag = await getFlagOrThrow(flagId);

  if (flag.isActive) throw new ConflictError("Feature flag is not archived");

  await updateFlagRecord(flagId, { isActive: true });
  return getFlag(flagId);
};

// ---- Tenant overrides ----

const formatOverride = (override: NonNullable<Awaited<ReturnType<typeof findFlagOverride>>>) => {
  const { admin, ...rest } = override;

  return {
    ...rest,
    tenant: {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      status: admin.status,
      businessName: admin.adminProfile?.businessName ?? null,
    },
  };
};

export const listFlagOverrides = async (flagId: string) => {
  await getFlagOrThrow(flagId);
  const overrides = await findFlagOverrides(flagId);
  return overrides.map(formatOverride);
};

export const setFlagOverride = async (flagId: string, adminId: string, body: FlagOverrideBody) => {
  const flag = await getFlagOrThrow(flagId);
  const tenant = await findTenantForOverride(adminId);

  if (!tenant) throw new NotFoundError("Tenant not found");

  const previous = await findFlagOverride(flagId, adminId);
  const override = await saveFlagOverride(flagId, adminId, body.enabled, body.reason ?? null);

  return {
    flag,
    tenant,
    override: formatOverride(override),
    summary: `${flag.key} forced ${body.enabled ? "on" : "off"}${body.reason ? `: ${body.reason}` : ""}`,
    changes: {
      override: { from: previous ? previous.enabled : null, to: body.enabled },
    } as AuditChanges,
  };
};

export const removeFlagOverride = async (flagId: string, adminId: string) => {
  const flag = await getFlagOrThrow(flagId);
  const existing = await findFlagOverride(flagId, adminId);

  if (!existing) throw new NotFoundError("This tenant has no override for the flag");

  await deleteFlagOverride(flagId, adminId);

  return {
    flag,
    summary: `${flag.key} override removed (was ${existing.enabled ? "on" : "off"})`,
    changes: { override: { from: existing.enabled, to: null } } as AuditChanges,
  };
};

// ---- Evaluation ----

// Which features a branch gets right now, and why. Used by support to answer
// "why can't this branch see X?", and later by the tenant apps.
export const evaluateFlagsForBranch = async (branchId: string) => {
  const branch = await findBranchFlagContext(branchId);

  if (!branch) throw new NotFoundError("Branch not found");

  const [flags, overrides] = await Promise.all([findFlags(true), findOverridesForTenant(branch.adminId)]);
  const overrideByFlag = new Map(overrides.map((item) => [item.flagId, item]));

  const subscription = branch.subscriptions[0] ?? null;
  const industry = branch.admin.adminProfile?.industry ?? null;

  const context = {
    adminId: branch.adminId,
    planId: subscription?.plan.id ?? null,
    industryId: industry?.id ?? null,
  };

  return {
    branch: { id: branch.id, name: branch.name },
    tenant: { id: branch.adminId, businessName: branch.admin.adminProfile?.businessName ?? null },
    industry,
    subscription,
    flags: flags.map((flag) => {
      const override = overrideByFlag.get(flag.id);
      const decision = evaluateFlag(flag, { ...context, override: override?.enabled });

      return {
        id: flag.id,
        key: flag.key,
        name: flag.name,
        ...decision,
        overrideReason: override?.reason ?? null,
      };
    }),
  };
};

// Flags switched on for an industry: the industry pack's modules.
export const flagsEnabledForIndustry = (flags: FlagRecord[], industryId: string) =>
  flags
    .filter((flag) => flag.isActive && cellValue(flag, "INDUSTRY", industryId).enabled)
    .map(({ id, key, name }) => ({ id, key, name }));
