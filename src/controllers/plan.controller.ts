import type { Request } from "express";

import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import {
  archivePlan,
  createPlan,
  deletePlan,
  getPlan,
  getTrialSettings,
  listPlans,
  restorePlan,
  updatePlan,
  updateTrialSettings,
} from "../services/plan.service.js";
import {
  getAuditContext,
  listAuditLogsForEntities,
  recordAudit,
} from "../services/audit-log.service.js";
import type {
  CreatePlanBody,
  PlanHistoryQuery,
  PlanListQuery,
  TrialSettingsBody,
  UpdatePlanBody,
} from "../schemas/plan.schema.js";

const planIdParam = (req: Request): string =>
  (req.params as { planId: string }).planId;

const auditPlan = (
  req: Request,
  action: AuditAction,
  plan: { id: string; name: string },
  details: { summary?: string; changes?: Record<string, { from?: unknown; to?: unknown }> } = {}
) =>
  recordAudit(getAuditContext(req), {
    action,
    entity: AuditEntity.PLAN,
    entityId: plan.id,
    targetLabel: plan.name,
    ...details,
  });

export const listPlansController = asyncHandler(async (req, res) => {
  const plans = await listPlans(req.query as unknown as PlanListQuery);

  sendResponse(res, HttpStatus.OK, {
    message: "Plans fetched successfully",
    data: plans,
  });
});

export const getPlanController = asyncHandler(async (req, res) => {
  const plan = await getPlan(planIdParam(req));

  sendResponse(res, HttpStatus.OK, {
    message: "Plan fetched successfully",
    data: plan,
  });
});

export const createPlanController = asyncHandler(async (req, res) => {
  const plan = await createPlan(req.body as CreatePlanBody);

  await auditPlan(req, AuditAction.PLAN_CREATED, plan, {
    summary: `${plan.code}: ${plan.currency} ${plan.monthlyPrice.toString()}/month`,
  });

  sendResponse(res, HttpStatus.CREATED, {
    message: "Plan created successfully",
    data: plan,
  });
});

export const updatePlanController = asyncHandler(async (req, res) => {
  const { plan, changes } = await updatePlan(planIdParam(req), req.body as UpdatePlanBody);

  if (Object.keys(changes).length > 0) {
    await auditPlan(req, AuditAction.PLAN_UPDATED, plan, {
      summary: `Updated ${Object.keys(changes).join(", ")}`,
      changes,
    });
  }

  sendResponse(res, HttpStatus.OK, {
    message: "Plan updated successfully. Price and limit changes apply to new subscriptions only",
    data: plan,
  });
});

export const archivePlanController = asyncHandler(async (req, res) => {
  const plan = await archivePlan(planIdParam(req));

  await auditPlan(req, AuditAction.PLAN_ARCHIVED, plan);

  sendResponse(res, HttpStatus.OK, {
    message: "Plan archived. Existing subscriptions continue; new ones cannot use it",
    data: plan,
  });
});

export const restorePlanController = asyncHandler(async (req, res) => {
  const plan = await restorePlan(planIdParam(req));

  await auditPlan(req, AuditAction.PLAN_RESTORED, plan);

  sendResponse(res, HttpStatus.OK, {
    message: "Plan restored successfully",
    data: plan,
  });
});

export const deletePlanController = asyncHandler(async (req, res) => {
  const plan = await deletePlan(planIdParam(req));

  await auditPlan(req, AuditAction.PLAN_DELETED, plan, { summary: plan.code });

  sendResponse(res, HttpStatus.OK, {
    message: "Plan deleted successfully",
    data: { id: plan.id },
  });
});

export const planHistoryController = asyncHandler(async (req, res) => {
  const result = await listAuditLogsForEntities(
    [AuditEntity.PLAN, AuditEntity.TRIAL_SETTINGS],
    req.query as unknown as PlanHistoryQuery
  );

  sendResponse(res, HttpStatus.OK, {
    message: "Plan history fetched successfully",
    data: result.items,
    meta: { ...result.meta },
  });
});

export const getTrialSettingsController = asyncHandler(async (_req, res) => {
  const settings = await getTrialSettings();

  sendResponse(res, HttpStatus.OK, {
    message: "Trial settings fetched successfully",
    data: settings,
  });
});

export const updateTrialSettingsController = asyncHandler(async (req, res) => {
  const { settings, changes, summary } = await updateTrialSettings(
    req.body as TrialSettingsBody
  );

  if (Object.keys(changes).length > 0) {
    await recordAudit(getAuditContext(req), {
      action: AuditAction.TRIAL_SETTINGS_UPDATED,
      entity: AuditEntity.TRIAL_SETTINGS,
      entityId: "1",
      targetLabel: "Free trial",
      summary,
      changes,
    });
  }

  sendResponse(res, HttpStatus.OK, {
    message: "Trial settings saved. They apply to trials started from now on",
    data: settings,
  });
});
