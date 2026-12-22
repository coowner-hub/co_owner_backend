import prisma from "../config/db.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { computeTax } from "../utils/billing-tax.js";

type Db = Prisma.TransactionClient | typeof prisma;

// The single settings row. The migration creates it; upsert covers a fresh DB.
export const getBillingSettings = (db: Db = prisma) =>
  db.billingSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });

export const updateBillingSettings = (data: Prisma.BillingSettingsUpdateInput) =>
  prisma.billingSettings.upsert({
    where: { id: 1 },
    create: { id: 1, ...(data as Prisma.BillingSettingsCreateInput) },
    update: data,
  });

// Place of supply: the branch's state, else the tenant's.
export const findBuyerState = async (db: Db, branchId: string) => {
  const branch = await db.branch.findUnique({
    where: { id: branchId },
    select: { state: true, admin: { select: { adminProfile: { select: { state: true } } } } },
  });

  return branch?.state ?? branch?.admin.adminProfile?.state ?? null;
};

// Tax on an amount charged to a branch, with the current settings.
export const taxForBranch = async (db: Db, branchId: string, amount: Prisma.Decimal) => {
  const [settings, buyerState] = await Promise.all([getBillingSettings(db), findBuyerState(db, branchId)]);
  return computeTax(amount, settings, buyerState);
};
