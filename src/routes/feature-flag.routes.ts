import { Router } from "express";

import {
  authenticate,
  requirePasswordChangeComplete,
} from "../middlewares/auth.middleware.js";
import { requirePermission } from "../middlewares/require-permission.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";
import validate from "../middlewares/validate.middleware.js";
import {
  createFlagSchema,
  evaluateFlagsQuerySchema,
  flagHistoryQuerySchema,
  flagIdParamSchema,
  flagListQuerySchema,
  flagOverrideParamSchema,
  flagOverrideSchema,
  flagRolloutSchema,
  flagRuleSchema,
  updateFlagSchema,
} from "../schemas/feature-flag.schema.js";
import {
  archiveFlagController,
  createFlagController,
  evaluateFlagsController,
  flagHistoryController,
  getFlagController,
  getFlagMatrixController,
  listFlagOverridesController,
  removeFlagOverrideController,
  restoreFlagController,
  setFlagOverrideController,
  setFlagRolloutController,
  setFlagRuleController,
  updateFlagController,
} from "../controllers/feature-flag.controller.js";

const canView = requirePermission(PermissionArea.FEATURE_FLAGS, PermissionLevel.VIEW);
const canEdit = requirePermission(PermissionArea.FEATURE_FLAGS, PermissionLevel.EDIT);
const canManage = requirePermission(PermissionArea.FEATURE_FLAGS, PermissionLevel.FULL);

// Mounted at /api/v1/super-admin/feature-flags
const router = Router();

router.use(authenticate, requirePasswordChangeComplete);

router.get("/", canView, validate({ query: flagListQuerySchema }), getFlagMatrixController);

// Registered before "/:flagId" so they are not read as flag IDs.
router.get("/history", canView, validate({ query: flagHistoryQuerySchema }), flagHistoryController);
router.get("/evaluate", canView, validate({ query: evaluateFlagsQuerySchema }), evaluateFlagsController);

router.post("/", canEdit, validate({ body: createFlagSchema }), createFlagController);

router.get("/:flagId", canView, validate({ params: flagIdParamSchema }), getFlagController);

router.patch(
  "/:flagId",
  canEdit,
  validate({ params: flagIdParamSchema, body: updateFlagSchema }),
  updateFlagController
);

router.put(
  "/:flagId/rules",
  canEdit,
  validate({ params: flagIdParamSchema, body: flagRuleSchema }),
  setFlagRuleController
);

router.patch(
  "/:flagId/rollout",
  canEdit,
  validate({ params: flagIdParamSchema, body: flagRolloutSchema }),
  setFlagRolloutController
);

router.patch("/:flagId/archive", canManage, validate({ params: flagIdParamSchema }), archiveFlagController);

router.patch("/:flagId/restore", canManage, validate({ params: flagIdParamSchema }), restoreFlagController);

router.get(
  "/:flagId/overrides",
  canView,
  validate({ params: flagIdParamSchema }),
  listFlagOverridesController
);

router.put(
  "/:flagId/overrides/:adminId",
  canEdit,
  validate({ params: flagOverrideParamSchema, body: flagOverrideSchema }),
  setFlagOverrideController
);

router.delete(
  "/:flagId/overrides/:adminId",
  canEdit,
  validate({ params: flagOverrideParamSchema }),
  removeFlagOverrideController
);

export default router;
