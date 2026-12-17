
import { Router } from "express";

import { authenticate, requirePasswordChangeComplete } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../middlewares/require-permission.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";

import  validate  from "../middlewares/validate.middleware.js";
import { adminStatusReasonSchema, createAdminSchema, getTenantsQuerySchema, updateAdminSchema } from "../schemas/super-admin.admin.schema.js";
import { activateAdminController, createAdminController, getTenantsController, suspendAdminController, updateAdminController } from "../controllers/super-admin.admin.controller.js";
import { adminIdParamSchema, branchIdParamSchema, createBranchSchema, updateBranchSchema } from "../schemas/super-admin.branch.schema.js";
import { activateBranchController, createBranchController, getAdminBranchesController, getBranchDetailsController, suspendBranchController, updateBranchController } from "../controllers/super-admin.branch.controller.js";

// NOTE: these URLs are used by the frontend, so they are kept as they are.
// The "/:branchId" routes are registered before the "/:adminId" routes with the
// same shape, so PATCH "/:adminId", "/:adminId/suspend" and "/:adminId/activate"
// are never reached. New tenant routes live under /api/v1/super-admin/tenants.
const adminRouter = Router();

const canView = requirePermission(PermissionArea.TENANTS, PermissionLevel.VIEW);
const canEdit = requirePermission(PermissionArea.TENANTS, PermissionLevel.EDIT);
const canManage = requirePermission(PermissionArea.TENANTS, PermissionLevel.FULL);

adminRouter.use(
  authenticate,
  requirePasswordChangeComplete,
  canView
);

// create admins (tenants)
adminRouter.post(
  "/",
  canEdit,
  validate({ body: createAdminSchema }),
  createAdminController
);

// get all tenants
adminRouter.get(
  "/",
  validate({ query: getTenantsQuerySchema }),
  getTenantsController
);

// create branch
adminRouter.post(
  "/:adminId/branches",
  canEdit,
  validate({
    params: adminIdParamSchema,
    body: createBranchSchema,
  }),
  createBranchController
);

// GET branch details
adminRouter.get(
  "/:branchId",
  validate({
    params: branchIdParamSchema,
  }),
  getBranchDetailsController
);

// PATCH branch details
adminRouter.patch(
  "/:branchId",
  canEdit,
  validate({
    params: branchIdParamSchema,
    body: updateBranchSchema,
  }),
  updateBranchController
);

// Suspend branch
adminRouter.patch(
  "/:branchId/suspend",
  canManage,
  validate({
    params: branchIdParamSchema,
  }),
  suspendBranchController
);

// Activate branch
adminRouter.patch(
  "/:branchId/activate",
  canManage,
  validate({
    params: branchIdParamSchema,
  }),
  activateBranchController
);

// get admin branches
adminRouter.get(
  "/:adminId/branches",
  validate({ params: adminIdParamSchema }),
  getAdminBranchesController
);

// update admin details (unreachable, see note above)
adminRouter.patch(
  "/:adminId",
  canEdit,
  validate({
    params: adminIdParamSchema,
    body: updateAdminSchema,
  }),
  updateAdminController
);

// Suspend ADMIN (unreachable, see note above)
adminRouter.patch(
  "/:adminId/suspend",
  canManage,
  validate({
    params: adminIdParamSchema,
    body: adminStatusReasonSchema,
  }),
  suspendAdminController
);

// Activate ADMIN (unreachable, see note above)
adminRouter.patch(
  "/:adminId/activate",
  canManage,
  validate({
    params: adminIdParamSchema,
    body: adminStatusReasonSchema,
  }),
  activateAdminController
);

export default adminRouter;
