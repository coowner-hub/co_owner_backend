import prisma from "../config/db.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import type { Prisma } from "../../generated/prisma/client.js";

type Db = Prisma.TransactionClient | typeof prisma;

const industrySelect = {
  id: true,
  code: true,
  name: true,
  description: true,
  terminology: true,
  sortOrder: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.IndustrySelect;

export type IndustryRecord = Prisma.IndustryGetPayload<{ select: typeof industrySelect }>;

// Short form embedded in tenant responses.
export const industrySummarySelect = {
  id: true,
  code: true,
  name: true,
} satisfies Prisma.IndustrySelect;

// Resolve the industry code a request sends as `businessType` (e.g. "SALON").
// Only active industries can be chosen for a tenant.
export const findActiveIndustryByCodeOrThrow = async (db: Db, code: string) => {
  const industry = await db.industry.findUnique({
    where: { code },
    select: { id: true, code: true, name: true, isActive: true },
  });

  if (!industry || !industry.isActive) {
    throw new BadRequestError(`Unknown or archived business type (industry): ${code}`);
  }

  return industry;
};

export const findIndustries = async (includeArchived: boolean) => {
  return prisma.industry.findMany({
    where: includeArchived ? {} : { isActive: true },
    select: industrySelect,
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
};

export const findIndustryById = async (industryId: string) => {
  return prisma.industry.findUnique({ where: { id: industryId }, select: industrySelect });
};

// Number of (not deleted) tenants per industry.
export const countTenantsByIndustry = async (): Promise<Map<string, number>> => {
  const rows = await prisma.adminProfile.groupBy({
    by: ["industryId"],
    where: { user: { deletedAt: null } },
    _count: { _all: true },
  });

  return new Map(rows.map((row) => [row.industryId, row._count._all]));
};

export const createIndustryRecord = async (data: Prisma.IndustryCreateInput) => {
  return prisma.industry.create({ data, select: industrySelect });
};

export const updateIndustryRecord = async (
  industryId: string,
  data: Prisma.IndustryUpdateInput
) => {
  return prisma.industry.update({ where: { id: industryId }, data, select: industrySelect });
};
