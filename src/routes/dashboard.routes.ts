import { Router } from "express";

import { authenticate, requirePasswordChangeComplete } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../middlewares/require-permission.middleware.js";
import validate from "../middlewares/validate.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";
import {
  atRiskQuerySchema,
  dashboardSummaryQuerySchema,
  mrrMovementQuerySchema,
  nudgeSchema,
  onboardingPipelineQuerySchema,
  onboardingSummaryQuerySchema,
} from "../schemas/dashboard.schema.js";
import { tenantIdParamSchema } from "../schemas/super-admin.tenant.schema.js";
import {
  atRiskController,
  dashboardSummaryController,
  mrrMovementController,
  nudgeTenantController,
  onboardingPipelineController,
  onboardingSummaryController,
  revenueByIndustryController,
  tenantsByPlanController,
} from "../controllers/dashboard.controller.js";

// ---- /api/v1/super-admin/dashboard ----

export const dashboardRouter = Router();
dashboardRouter.use(authenticate, requirePasswordChangeComplete, requirePermission(PermissionArea.DASHBOARD, PermissionLevel.VIEW));

dashboardRouter.get("/summary", validate({ query: dashboardSummaryQuerySchema }), dashboardSummaryController);
dashboardRouter.get("/mrr-movement", validate({ query: mrrMovementQuerySchema }), mrrMovementController);
dashboardRouter.get("/revenue-by-industry", revenueByIndustryController);
dashboardRouter.get("/tenants-by-plan", tenantsByPlanController);
dashboardRouter.get("/at-risk", validate({ query: atRiskQuerySchema }), atRiskController);

// ---- /api/v1/super-admin/onboarding (permission area TENANTS) ----

export const onboardingRouter = Router();
onboardingRouter.use(authenticate, requirePasswordChangeComplete, requirePermission(PermissionArea.TENANTS, PermissionLevel.VIEW));

onboardingRouter.get("/summary", validate({ query: onboardingSummaryQuerySchema }), onboardingSummaryController);
onboardingRouter.get("/pipeline", validate({ query: onboardingPipelineQuerySchema }), onboardingPipelineController);
onboardingRouter.post(
  "/:adminId/nudge",
  requirePermission(PermissionArea.TENANTS, PermissionLevel.EDIT),
  validate({ params: tenantIdParamSchema, body: nudgeSchema }),
  nudgeTenantController
);
