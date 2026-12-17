import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";

const planSelect = {
  id: true,
  name: true,
  code: true,
  description: true,
  monthlyPrice: true,
  yearlyPrice: true,
  currency: true,
  maxStaffSeats: true,
  maxBillsPerMonth: true,
  maxMessagesPerMonth: true,
  storageLimitMb: true,
  highlights: true,
  features: true,
  isPopular: true,
  sortOrder: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PlanSelect;

export type PlanRecord = Prisma.PlanGetPayload<{ select: typeof planSelect }>;

export const findPlans = async (includeArchived: boolean) => {
  return prisma.plan.findMany({
    where: includeArchived ? {} : { isActive: true },
    select: planSelect,
    orderBy: [{ sortOrder: "asc" }, { monthlyPrice: "asc" }, { name: "asc" }],
  });
};

export const findPlanById = async (planId: string) => {
  return prisma.plan.findUnique({ where: { id: planId }, select: planSelect });
};

export interface PlanUsage {
  branches: number; // branches currently on the plan (active or in trial)
  tenants: number; // distinct tenants with at least one such branch
}

// Current usage per plan, counting subscriptions that are ACTIVE or TRIAL.
export const findPlanUsage = async (): Promise<Map<string, PlanUsage>> => {
  const rows = await prisma.$queryRaw<
    { planId: string; branches: bigint; tenants: bigint }[]
  >`
    SELECT s."planId",
           COUNT(DISTINCT s."branchId") AS branches,
           COUNT(DISTINCT b."adminId") AS tenants
    FROM "Subscription" s
    JOIN "Branch" b ON b."id" = s."branchId"
    WHERE s."status" IN ('ACTIVE', 'TRIAL')
      AND b."deletedAt" IS NULL
    GROUP BY s."planId"
  `;

  return new Map(
    rows.map((row) => [
      row.planId,
      { branches: Number(row.branches), tenants: Number(row.tenants) },
    ])
  );
};

export const countPlanSubscriptions = async (planId: string) => {
  return prisma.subscription.count({ where: { planId } });
};

type PlanWriteData = Omit<Prisma.PlanUncheckedCreateInput, "id">;

// Only one plan can carry the "Most popular" badge.
export const createPlanRecord = async (data: PlanWriteData) => {
  return prisma.$transaction(async (tx) => {
    if (data.isPopular) {
      await tx.plan.updateMany({ where: { isPopular: true }, data: { isPopular: false } });
    }

    return tx.plan.create({ data, select: planSelect });
  });
};

export const updatePlanRecord = async (
  planId: string,
  data: Prisma.PlanUncheckedUpdateInput
) => {
  return prisma.$transaction(async (tx) => {
    if (data.isPopular === true) {
      await tx.plan.updateMany({
        where: { isPopular: true, id: { not: planId } },
        data: { isPopular: false },
      });
    }

    return tx.plan.update({ where: { id: planId }, data, select: planSelect });
  });
};

export const deletePlanRecord = async (planId: string) => {
  return prisma.plan.delete({ where: { id: planId }, select: { id: true } });
};

// ---- Trial settings (single row, id = 1) ----

const trialSettingsSelect = {
  isEnabled: true,
  trialDays: true,
  planId: true,
  updatedAt: true,
  plan: {
    select: { id: true, name: true, code: true, isActive: true },
  },
} satisfies Prisma.TrialSettingsSelect;

export const findTrialSettings = async () => {
  // The migration inserts the row; upsert keeps this safe on a fresh database.
  return prisma.trialSettings.upsert({
    where: { id: 1 },
    update: {},
    create: { id: 1 },
    select: trialSettingsSelect,
  });
};

export const saveTrialSettings = async (data: {
  isEnabled: boolean;
  trialDays: number;
  planId: string | null;
}) => {
  return prisma.trialSettings.upsert({
    where: { id: 1 },
    update: data,
    create: { id: 1, ...data },
    select: trialSettingsSelect,
  });
};
