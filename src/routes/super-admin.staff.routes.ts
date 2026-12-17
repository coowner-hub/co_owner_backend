import { Router } from "express";

import {
  authenticate,
  requirePasswordChangeComplete,
} from "../middlewares/auth.middleware.js";
import {
  requirePermission,
} from "../middlewares/require-permission.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";
import validate from "../middlewares/validate.middleware.js";
import {
  createStaffSchema,
  staffIdParamSchema,
  staffListQuerySchema,
  staffStatusReasonSchema,
  updateStaffSchema,
} from "../schemas/super-admin.staff.schema.js";
import {
  activateStaffController,
  createStaffController,
  getRolePermissionsController,
  getStaffController,
  listStaffController,
  suspendStaffController,
  updateStaffController,
} from "../controllers/super-admin.staff.controller.js";

// Mounted at /api/v1/super-admin/staff
const staffRouter = Router();

staffRouter.use(authenticate, requirePasswordChangeComplete);

const canView = requirePermission(PermissionArea.STAFF, PermissionLevel.VIEW);
const canManage = requirePermission(PermissionArea.STAFF, PermissionLevel.FULL);

staffRouter.get(
  "/",
  canView,
  validate({ query: staffListQuerySchema }),
  listStaffController
);

// Registered before "/:staffId" so it is not read as a staff ID.
staffRouter.get("/roles", canView, getRolePermissionsController);

staffRouter.post(
  "/",
  canManage,
  validate({ body: createStaffSchema }),
  createStaffController
);

staffRouter.get(
  "/:staffId",
  canView,
  validate({ params: staffIdParamSchema }),
  getStaffController
);

staffRouter.patch(
  "/:staffId",
  canManage,
  validate({ params: staffIdParamSchema, body: updateStaffSchema }),
  updateStaffController
);

staffRouter.patch(
  "/:staffId/suspend",
  canManage,
  validate({ params: staffIdParamSchema, body: staffStatusReasonSchema }),
  suspendStaffController
);

staffRouter.patch(
  "/:staffId/activate",
  canManage,
  validate({ params: staffIdParamSchema, body: staffStatusReasonSchema }),
  activateStaffController
);

export default staffRouter;
