import type { Request } from "express";

import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction } from "../constants/audit-actions.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import { auditTenantAction, getAuditContext } from "../services/audit-log.service.js";
import {
  getAtRiskTenants,
  getDashboardSummary,
  getMrrMovement,
  getRevenueByIndustry,
  getTenantsByPlan,
} from "../services/dashboard.service.js";
import { getOnboardingPipeline, getOnboardingSummary, nudgeTenant } from "../services/onboarding.service.js";
import type {
  AtRiskQuery,
  DashboardSummaryQuery,
  MrrMovementQuery,
  NudgeBody,
  OnboardingPipelineQuery,
  OnboardingSummaryQuery,
} from "../schemas/dashboard.schema.js";

const actorId = (req: Request) => {
  if (!req.user) throw new UnauthorizedError("Authentication required");
  return req.user.id;
};

// ---- Dashboard ----

export const dashboardSummaryController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Dashboard summary fetched",
    data: await getDashboardSummary(req.query as unknown as DashboardSummaryQuery),
  });
});

export const mrrMovementController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "MRR movement fetched",
    data: await getMrrMovement(req.query as unknown as MrrMovementQuery),
  });
});

export const revenueByIndustryController = asyncHandler(async (_req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Revenue by industry fetched", data: await getRevenueByIndustry() });
});

export const tenantsByPlanController = asyncHandler(async (_req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Tenants by plan fetched", data: await getTenantsByPlan() });
});

export const atRiskController = asyncHandler(async (req, res) => {
  const { items, meta } = await getAtRiskTenants(req.query as unknown as AtRiskQuery);
  sendResponse(res, HttpStatus.OK, { message: "At-risk tenants fetched", data: items, meta: { ...meta } });
});

// ---- Onboarding ----

export const onboardingSummaryController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Onboarding summary fetched",
    data: await getOnboardingSummary(req.query as unknown as OnboardingSummaryQuery),
  });
});

export const onboardingPipelineController = asyncHandler(async (req, res) => {
  const { items, meta } = await getOnboardingPipeline(req.query as unknown as OnboardingPipelineQuery);
  sendResponse(res, HttpStatus.OK, { message: "Onboarding pipeline fetched", data: items, meta: { ...meta } });
});

export const nudgeTenantController = asyncHandler(async (req, res) => {
  const adminId = (req.params as { adminId: string }).adminId;
  const result = await nudgeTenant(adminId, req.body as NudgeBody, actorId(req));

  await auditTenantAction(getAuditContext(req), AuditAction.TENANT_NUDGED, adminId, {
    summary: `${result.stage.replace(/_/g, " ").toLowerCase()}: ${result.results
      .map((r) => `${r.channel.toLowerCase()} ${r.status.toLowerCase()}`)
      .join(", ")}`,
    metadata: { stage: result.stage, results: result.results },
  });

  const sent = result.results.filter((r) => r.status === "SENT");
  sendResponse(res, sent.length ? HttpStatus.CREATED : HttpStatus.BAD_GATEWAY, {
    message: sent.length ? `Nudge sent (${sent.map((r) => r.channel.toLowerCase()).join(" and ")})` : "The nudge could not be sent",
    data: result,
  });
});
