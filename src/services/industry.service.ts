import {
  countTenantsByIndustry,
  createIndustryRecord,
  findIndustries,
  findIndustryById,
  updateIndustryRecord,
  type IndustryRecord,
} from "../repositories/industry.repository.js";
import { findFlags, type FlagRecord } from "../repositories/feature-flag.repository.js";
import { flagsEnabledForIndustry } from "./feature-flag.service.js";
import type {
  CreateIndustryBody,
  IndustryListQuery,
  UpdateIndustryBody,
} from "../schemas/industry.schema.js";
import type { AuditChanges } from "./audit-log.service.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";

const isUniqueConstraintError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === "P2002";

const formatIndustry = (
  industry: IndustryRecord,
  tenantCounts: Map<string, number>,
  flags: FlagRecord[]
) => ({
  ...industry,
  tenantCount: tenantCounts.get(industry.id) ?? 0,
  // The pack's modules: feature flags switched on for this industry.
  modules: flagsEnabledForIndustry(flags, industry.id),
});

const getIndustryOrThrow = async (industryId: string) => {
  const industry = await findIndustryById(industryId);

  if (!industry) {
    throw new NotFoundError("Industry not found");
  }

  return industry;
};

export const listIndustries = async (query: IndustryListQuery) => {
  const [industries, tenantCounts, flags] = await Promise.all([
    findIndustries(query.includeArchived ?? false),
    countTenantsByIndustry(),
    findFlags(false),
  ]);

  return industries.map((industry) => formatIndustry(industry, tenantCounts, flags));
};

export const getIndustry = async (industryId: string) => {
  const [industry, tenantCounts, flags] = await Promise.all([
    getIndustryOrThrow(industryId),
    countTenantsByIndustry(),
    findFlags(false),
  ]);

  return formatIndustry(industry, tenantCounts, flags);
};

export const createIndustry = async (body: CreateIndustryBody) => {
  try {
    const industry = await createIndustryRecord({
      code: body.code,
      name: body.name,
      description: body.description ?? null,
      terminology: body.terminology,
      sortOrder: body.sortOrder,
    });

    return getIndustry(industry.id);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError(`An industry with code ${body.code} already exists`);
    }

    throw error;
  }
};

const comparable = (value: unknown) =>
  value !== null && typeof value === "object" ? JSON.stringify(value) : value;

export const updateIndustry = async (industryId: string, body: UpdateIndustryBody) => {
  const before = await getIndustryOrThrow(industryId);
  const after = await updateIndustryRecord(industryId, body);

  const changes: AuditChanges = {};

  for (const field of ["name", "description", "terminology", "sortOrder"] as const) {
    if (body[field] !== undefined && comparable(before[field]) !== comparable(after[field])) {
      changes[field] = { from: before[field], to: after[field] };
    }
  }

  return { industry: await getIndustry(industryId), changes };
};

// Archived industries keep their tenants but cannot be chosen for new ones.
export const archiveIndustry = async (industryId: string) => {
  const industry = await getIndustryOrThrow(industryId);

  if (!industry.isActive) {
    throw new ConflictError("Industry is already archived");
  }

  await updateIndustryRecord(industryId, { isActive: false });

  return getIndustry(industryId);
};

export const restoreIndustry = async (industryId: string) => {
  const industry = await getIndustryOrThrow(industryId);

  if (industry.isActive) {
    throw new ConflictError("Industry is not archived");
  }

  await updateIndustryRecord(industryId, { isActive: true });

  return getIndustry(industryId);
};
