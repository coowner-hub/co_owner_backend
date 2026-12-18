import { Router } from "express";

import {
  authenticate,
  requirePasswordChangeComplete,
} from "../middlewares/auth.middleware.js";
import { requirePermission } from "../middlewares/require-permission.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";
import validate from "../middlewares/validate.middleware.js";
import {
  createIndustrySchema,
  industryIdParamSchema,
  industryListQuerySchema,
  updateIndustrySchema,
} from "../schemas/industry.schema.js";
import {
  archiveIndustryController,
  createIndustryController,
  getIndustryController,
  listIndustriesController,
  restoreIndustryController,
  updateIndustryController,
} from "../controllers/industry.controller.js";

const canView = requirePermission(PermissionArea.FEATURE_FLAGS, PermissionLevel.VIEW);
const canEdit = requirePermission(PermissionArea.FEATURE_FLAGS, PermissionLevel.EDIT);
const canManage = requirePermission(PermissionArea.FEATURE_FLAGS, PermissionLevel.FULL);

// Mounted at /api/v1/super-admin/industries
const router = Router();

router.use(authenticate, requirePasswordChangeComplete);

router.get("/", canView, validate({ query: industryListQuerySchema }), listIndustriesController);

router.post("/", canEdit, validate({ body: createIndustrySchema }), createIndustryController);

router.get("/:industryId", canView, validate({ params: industryIdParamSchema }), getIndustryController);

router.patch(
  "/:industryId",
  canEdit,
  validate({ params: industryIdParamSchema, body: updateIndustrySchema }),
  updateIndustryController
);

router.patch(
  "/:industryId/archive",
  canManage,
  validate({ params: industryIdParamSchema }),
  archiveIndustryController
);

router.patch(
  "/:industryId/restore",
  canManage,
  validate({ params: industryIdParamSchema }),
  restoreIndustryController
);

export default router;
