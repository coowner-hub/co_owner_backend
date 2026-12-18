import type { Request } from "express";

import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import {
  archiveFlag,
  createFlag,
  evaluateFlagsForBranch,
  getFlag,
  getFlagMatrix,
  listFlagOverrides,
  removeFlagOverride,
  restoreFlag,
  setFlagOverride,
  setFlagRollout,
  setFlagRule,
  updateFlag,
} from "../services/feature-flag.service.js";
import {
  getAuditContext,
  listAuditLogsForEntities,
  recordAudit,
  type AuditChanges,
} from "../services/audit-log.service.js";
import type {
  CreateFlagBody,
  EvaluateFlagsQuery,
  FlagHistoryQuery,
  FlagListQuery,
  FlagOverrideBody,
  FlagRolloutBody,
  FlagRuleBody,
  UpdateFlagBody,
} from "../schemas/feature-flag.schema.js";

const flagIdParam = (req: Request): string => (req.params as { flagId: string }).flagId;
const adminIdParam = (req: Request): string => (req.params as { adminId: string }).adminId;

const auditFlag = (
  req: Request,
  action: AuditAction,
  flag: { id: string; key: string },
  details: { summary?: string; changes?: AuditChanges; adminId?: string } = {}
) =>
  recordAudit(getAuditContext(req), {
    action,
    entity: AuditEntity.FEATURE_FLAG,
    entityId: flag.id,
    targetLabel: flag.key,
    ...details,
  });

export const getFlagMatrixController = asyncHandler(async (req, res) => {
  const matrix = await getFlagMatrix(req.query as unknown as FlagListQuery);

  sendResponse(res, HttpStatus.OK, {
    message: "Feature flags fetched successfully",
    data: matrix,
  });
});

export const getFlagController = asyncHandler(async (req, res) => {
  const flag = await getFlag(flagIdParam(req));

  sendResponse(res, HttpStatus.OK, {
    message: "Feature flag fetched successfully",
    data: flag,
  });
});

export const createFlagController = asyncHandler(async (req, res) => {
  const flag = await createFlag(req.body as CreateFlagBody);

  await auditFlag(req, AuditAction.FLAG_CREATED, flag, {
    summary: `${flag.name}, default ${flag.defaultEnabled ? "on" : "off"}, rollout ${flag.rolloutPercent}%`,
  });

  sendResponse(res, HttpStatus.CREATED, {
    message: "Feature flag created successfully",
    data: flag,
  });
});

export const updateFlagController = asyncHandler(async (req, res) => {
  const { flag, changes } = await updateFlag(flagIdParam(req), req.body as UpdateFlagBody);

  if (Object.keys(changes).length > 0) {
    await auditFlag(req, AuditAction.FLAG_UPDATED, flag, {
      summary: `Updated ${Object.keys(changes).join(", ")}`,
      changes,
    });
  }

  sendResponse(res, HttpStatus.OK, {
    message: "Feature flag updated successfully",
    data: flag,
  });
});

export const setFlagRuleController = asyncHandler(async (req, res) => {
  const { flag, changed, summary, changes } = await setFlagRule(
    flagIdParam(req),
    req.body as FlagRuleBody
  );

  if (changed) {
    await auditFlag(req, AuditAction.FLAG_RULE_CHANGED, flag, { summary, changes });
  }

  sendResponse(res, HttpStatus.OK, {
    message: "Flag rule saved",
    data: flag,
  });
});

export const setFlagRolloutController = asyncHandler(async (req, res) => {
  const { flag, changed, summary, changes } = await setFlagRollout(
    flagIdParam(req),
    req.body as FlagRolloutBody
  );

  if (changed) {
    await auditFlag(req, AuditAction.FLAG_ROLLOUT_CHANGED, flag, { summary, changes });
  }

  sendResponse(res, HttpStatus.OK, {
    message: "Rollout saved",
    data: flag,
  });
});

export const archiveFlagController = asyncHandler(async (req, res) => {
  const flag = await archiveFlag(flagIdParam(req));

  await auditFlag(req, AuditAction.FLAG_ARCHIVED, flag);

  sendResponse(res, HttpStatus.OK, {
    message: "Feature flag archived. It is now off for every tenant",
    data: flag,
  });
});

export const restoreFlagController = asyncHandler(async (req, res) => {
  const flag = await restoreFlag(flagIdParam(req));

  await auditFlag(req, AuditAction.FLAG_RESTORED, flag);

  sendResponse(res, HttpStatus.OK, {
    message: "Feature flag restored successfully",
    data: flag,
  });
});

export const listFlagOverridesController = asyncHandler(async (req, res) => {
  const overrides = await listFlagOverrides(flagIdParam(req));

  sendResponse(res, HttpStatus.OK, {
    message: "Tenant overrides fetched successfully",
    data: overrides,
  });
});

export const setFlagOverrideController = asyncHandler(async (req, res) => {
  const adminId = adminIdParam(req);
  const { flag, override, summary, changes } = await setFlagOverride(
    flagIdParam(req),
    adminId,
    req.body as FlagOverrideBody
  );

  await auditFlag(req, AuditAction.FLAG_OVERRIDE_SET, flag, { summary, changes, adminId });

  sendResponse(res, HttpStatus.OK, {
    message: "Tenant override saved",
    data: override,
  });
});

export const removeFlagOverrideController = asyncHandler(async (req, res) => {
  const adminId = adminIdParam(req);
  const { flag, summary, changes } = await removeFlagOverride(flagIdParam(req), adminId);

  await auditFlag(req, AuditAction.FLAG_OVERRIDE_REMOVED, flag, { summary, changes, adminId });

  sendResponse(res, HttpStatus.OK, {
    message: "Tenant override removed. The plan and industry rules apply again",
    data: { flagId: flag.id, adminId },
  });
});

export const evaluateFlagsController = asyncHandler(async (req, res) => {
  const { branchId } = req.query as unknown as EvaluateFlagsQuery;
  const result = await evaluateFlagsForBranch(branchId);

  sendResponse(res, HttpStatus.OK, {
    message: "Feature flags evaluated for the branch",
    data: result,
  });
});

export const flagHistoryController = asyncHandler(async (req, res) => {
  const result = await listAuditLogsForEntities(
    [AuditEntity.FEATURE_FLAG, AuditEntity.INDUSTRY],
    req.query as unknown as FlagHistoryQuery
  );

  sendResponse(res, HttpStatus.OK, {
    message: "Flag history fetched successfully",
    data: result.items,
    meta: { ...result.meta },
  });
});
