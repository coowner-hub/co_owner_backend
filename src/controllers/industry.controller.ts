import type { Request } from "express";

import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import {
  archiveIndustry,
  createIndustry,
  getIndustry,
  listIndustries,
  restoreIndustry,
  updateIndustry,
} from "../services/industry.service.js";
import { getAuditContext, recordAudit, type AuditChanges } from "../services/audit-log.service.js";
import type {
  CreateIndustryBody,
  IndustryListQuery,
  UpdateIndustryBody,
} from "../schemas/industry.schema.js";

const industryIdParam = (req: Request): string =>
  (req.params as { industryId: string }).industryId;

const auditIndustry = (
  req: Request,
  action: AuditAction,
  industry: { id: string; name: string },
  details: { summary?: string; changes?: AuditChanges } = {}
) =>
  recordAudit(getAuditContext(req), {
    action,
    entity: AuditEntity.INDUSTRY,
    entityId: industry.id,
    targetLabel: industry.name,
    ...details,
  });

export const listIndustriesController = asyncHandler(async (req, res) => {
  const industries = await listIndustries(req.query as unknown as IndustryListQuery);

  sendResponse(res, HttpStatus.OK, {
    message: "Industries fetched successfully",
    data: industries,
  });
});

export const getIndustryController = asyncHandler(async (req, res) => {
  const industry = await getIndustry(industryIdParam(req));

  sendResponse(res, HttpStatus.OK, {
    message: "Industry fetched successfully",
    data: industry,
  });
});

export const createIndustryController = asyncHandler(async (req, res) => {
  const industry = await createIndustry(req.body as CreateIndustryBody);

  await auditIndustry(req, AuditAction.INDUSTRY_CREATED, industry, { summary: industry.code });

  sendResponse(res, HttpStatus.CREATED, {
    message: "Industry created successfully",
    data: industry,
  });
});

export const updateIndustryController = asyncHandler(async (req, res) => {
  const { industry, changes } = await updateIndustry(
    industryIdParam(req),
    req.body as UpdateIndustryBody
  );

  if (Object.keys(changes).length > 0) {
    await auditIndustry(req, AuditAction.INDUSTRY_UPDATED, industry, {
      summary: `Updated ${Object.keys(changes).join(", ")}`,
      changes,
    });
  }

  sendResponse(res, HttpStatus.OK, {
    message: "Industry updated successfully",
    data: industry,
  });
});

export const archiveIndustryController = asyncHandler(async (req, res) => {
  const industry = await archiveIndustry(industryIdParam(req));

  await auditIndustry(req, AuditAction.INDUSTRY_ARCHIVED, industry);

  sendResponse(res, HttpStatus.OK, {
    message: "Industry archived. Existing tenants keep it; new tenants cannot choose it",
    data: industry,
  });
});

export const restoreIndustryController = asyncHandler(async (req, res) => {
  const industry = await restoreIndustry(industryIdParam(req));

  await auditIndustry(req, AuditAction.INDUSTRY_RESTORED, industry);

  sendResponse(res, HttpStatus.OK, {
    message: "Industry restored successfully",
    data: industry,
  });
});
