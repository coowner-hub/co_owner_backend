import prisma from "../config/db.js";
import type { FlagScope, Prisma } from "../../generated/prisma/client.js";
import { accessSubscriptionWhere } from "./subscription.repository.js";

const ruleSelect = {
  id: true,
  scope: true,
  planId: true,
  industryId: true,
  enabled: true,
  updatedAt: true,
} satisfies Prisma.FeatureFlagRuleSelect;

const flagSelect = {
  id: true,
  key: true,
  name: true,
  description: true,
  defaultEnabled: true,
  rolloutPercent: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  rules: { select: ruleSelect },
  _count: { select: { overrides: true } },
} satisfies Prisma.FeatureFlagSelect;

export type FlagRecord = Prisma.FeatureFlagGetPayload<{ select: typeof flagSelect }>;

export const findFlags = async (includeArchived: boolean) => {
  return prisma.featureFlag.findMany({
    where: includeArchived ? {} : { isActive: true },
    select: flagSelect,
    orderBy: [{ isActive: "desc" }, { key: "asc" }],
  });
};

export const findFlagById = async (flagId: string) => {
  return prisma.featureFlag.findUnique({ where: { id: flagId }, select: flagSelect });
};

export const createFlagRecord = async (data: Prisma.FeatureFlagCreateInput) => {
  return prisma.featureFlag.create({ data, select: flagSelect });
};

export const updateFlagRecord = async (flagId: string, data: Prisma.FeatureFlagUpdateInput) => {
  return prisma.featureFlag.update({ where: { id: flagId }, data, select: flagSelect });
};

// Set one cell of the matrix. enabled = null removes the rule, so the cell
// falls back to the flag's defaultEnabled.
export const saveFlagRule = async (
  flagId: string,
  scope: FlagScope,
  targetId: string,
  enabled: boolean | null
) => {
  const target = scope === "PLAN" ? { planId: targetId } : { industryId: targetId };

  if (enabled === null) {
    await prisma.featureFlagRule.deleteMany({ where: { flagId, scope, ...target } });
    return;
  }

  const where =
    scope === "PLAN"
      ? { flagId_planId: { flagId, planId: targetId } }
      : { flagId_industryId: { flagId, industryId: targetId } };

  await prisma.featureFlagRule.upsert({
    where,
    create: { flagId, scope, enabled, ...target },
    update: { enabled },
  });
};

// ---- Tenant overrides ----

const overrideSelect = {
  id: true,
  enabled: true,
  reason: true,
  createdAt: true,
  updatedAt: true,
  admin: {
    select: {
      id: true,
      name: true,
      email: true,
      status: true,
      adminProfile: { select: { businessName: true } },
    },
  },
} satisfies Prisma.TenantFeatureOverrideSelect;

export const findFlagOverrides = async (flagId: string) => {
  return prisma.tenantFeatureOverride.findMany({
    where: { flagId },
    select: overrideSelect,
    orderBy: { updatedAt: "desc" },
  });
};

export const findFlagOverride = async (flagId: string, adminId: string) => {
  return prisma.tenantFeatureOverride.findUnique({
    where: { flagId_adminId: { flagId, adminId } },
    select: overrideSelect,
  });
};

export const saveFlagOverride = async (
  flagId: string,
  adminId: string,
  enabled: boolean,
  reason: string | null
) => {
  return prisma.tenantFeatureOverride.upsert({
    where: { flagId_adminId: { flagId, adminId } },
    create: { flagId, adminId, enabled, reason },
    update: { enabled, reason },
    select: overrideSelect,
  });
};

export const deleteFlagOverride = async (flagId: string, adminId: string) => {
  await prisma.tenantFeatureOverride.delete({
    where: { flagId_adminId: { flagId, adminId } },
  });
};

export const findTenantForOverride = async (adminId: string) => {
  return prisma.user.findFirst({
    where: { id: adminId, role: "ADMIN", deletedAt: null },
    select: { id: true, name: true, adminProfile: { select: { businessName: true } } },
  });
};

// ---- Evaluation context ----

// What decides a branch's features: its tenant, the tenant's industry, and
// the plan of the branch's current ACTIVE or TRIAL subscription.
export const findBranchFlagContext = async (branchId: string) => {
  const now = new Date();

  return prisma.branch.findFirst({
    where: { id: branchId, deletedAt: null },
    select: {
      id: true,
      name: true,
      adminId: true,
      admin: {
        select: {
          adminProfile: {
            select: { businessName: true, industry: { select: { id: true, code: true, name: true } } },
          },
        },
      },
      subscriptions: {
        // A branch in its grace period keeps its features.
        where: accessSubscriptionWhere(now),
        orderBy: { endsAt: "desc" },
        take: 1,
        select: {
          id: true,
          status: true,
          billingCycle: true,
          endsAt: true,
          plan: { select: { id: true, code: true, name: true } },
        },
      },
    },
  });
};

export const findOverridesForTenant = async (adminId: string) => {
  return prisma.tenantFeatureOverride.findMany({
    where: { adminId },
    select: { flagId: true, enabled: true, reason: true },
  });
};
