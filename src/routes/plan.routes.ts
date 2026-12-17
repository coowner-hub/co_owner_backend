import { Router } from "express";

import {
  authenticate,
  requirePasswordChangeComplete,
} from "../middlewares/auth.middleware.js";
import { requirePermission } from "../middlewares/require-permission.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";
import validate from "../middlewares/validate.middleware.js";
import {
  createPlanSchema,
  planHistoryQuerySchema,
  planIdParamSchema,
  planListQuerySchema,
  trialSettingsSchema,
  updatePlanSchema,
} from "../schemas/plan.schema.js";
import {
  archivePlanController,
  createPlanController,
  deletePlanController,
  getPlanController,
  getTrialSettingsController,
  listPlansController,
  planHistoryController,
  restorePlanController,
  updatePlanController,
  updateTrialSettingsController,
} from "../controllers/plan.controller.js";

const canView = requirePermission(PermissionArea.BILLING, PermissionLevel.VIEW);
const canEdit = requirePermission(PermissionArea.BILLING, PermissionLevel.EDIT);
const canManage = requirePermission(PermissionArea.BILLING, PermissionLevel.FULL);

// Mounted at /api/v1/super-admin/plans
export const planRouter = Router();

planRouter.use(authenticate, requirePasswordChangeComplete);

planRouter.get("/", canView, validate({ query: planListQuerySchema }), listPlansController);

// Registered before "/:planId" so they are not read as plan IDs.
planRouter.get("/history", canView, validate({ query: planHistoryQuerySchema }), planHistoryController);

planRouter.post("/", canEdit, validate({ body: createPlanSchema }), createPlanController);

planRouter.get("/:planId", canView, validate({ params: planIdParamSchema }), getPlanController);

planRouter.patch(
  "/:planId",
  canEdit,
  validate({ params: planIdParamSchema, body: updatePlanSchema }),
  updatePlanController
);

planRouter.patch("/:planId/archive", canManage, validate({ params: planIdParamSchema }), archivePlanController);

planRouter.patch("/:planId/restore", canManage, validate({ params: planIdParamSchema }), restorePlanController);

planRouter.delete("/:planId", canManage, validate({ params: planIdParamSchema }), deletePlanController);

// Mounted at /api/v1/super-admin/trial-settings
export const trialSettingsRouter = Router();

trialSettingsRouter.use(authenticate, requirePasswordChangeComplete);

trialSettingsRouter.get("/", canView, getTrialSettingsController);

trialSettingsRouter.put("/", canManage, validate({ body: trialSettingsSchema }), updateTrialSettingsController);
