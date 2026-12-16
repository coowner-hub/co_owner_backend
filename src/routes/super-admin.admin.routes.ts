
import { Router } from "express";

import { authenticate, requirePasswordChangeComplete } from "../middlewares/auth.middleware.js";
import { authorizeRoles } from "../middlewares/authorize-roles.middleware.js";
import { UserRole } from "../constants/roles.js";

import  validate  from "../middlewares/validate.middleware.js";
import { adminStatusReasonSchema, createAdminSchema, getTenantsQuerySchema, updateAdminSchema } from "../schemas/super-admin.admin.schema.js";
import { activateAdminController, createAdminController, getTenantsController, suspendAdminController, updateAdminController } from "../controllers/super-admin.admin.controller.js";
import { adminIdParamSchema, branchIdParamSchema, createBranchSchema, updateBranchSchema } from "../schemas/super-admin.branch.schema.js";
import { activateBranchController, createBranchController, getAdminBranchesController, getBranchDetailsController, suspendBranchController, updateBranchController } from "../controllers/super-admin.branch.controller.js";

const adminRouter = Router();

adminRouter.use(
  authenticate,
  requirePasswordChangeComplete,
  authorizeRoles(UserRole.SUPER_ADMIN)
);

// TODO : create admins (tenants)

adminRouter.post(
  "/",
  validate({ body: createAdminSchema }),
  createAdminController
);

//TODO : get all tenants
adminRouter.get(
  "/",
  validate({ query: getTenantsQuerySchema }),
  getTenantsController
);

// TODO : create branch
adminRouter.post(
  "/:adminId/branches",
  validate({
    params: adminIdParamSchema,
    body: createBranchSchema,
  }),
  createBranchController
);

// TODO : Branch related api's 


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
  validate({
    params: branchIdParamSchema,
    body: updateBranchSchema,
  }),
  updateBranchController
);

// Suspend branch
adminRouter.patch(
  "/:branchId/suspend",
  validate({
    params: branchIdParamSchema,
  }),
  suspendBranchController
);

// Activate branch
adminRouter.patch(
  "/:branchId/activate",
  validate({
    params: branchIdParamSchema,
  }),
  activateBranchController
);


// TODO : get admin branches 
adminRouter.get(
  "/:adminId/branches",
  validate({ params: adminIdParamSchema }),
  getAdminBranchesController
);

// TODO : update admin details 
adminRouter.patch(
  "/:adminId",
  validate({
    params: adminIdParamSchema,
    body: updateAdminSchema,
  }),
  updateAdminController
);






//TODO :  Suspend ADMIN

adminRouter.patch(
  "/:adminId/suspend",
  validate({
    params: adminIdParamSchema,
    body: adminStatusReasonSchema,
  }),
  suspendAdminController
);

// TODO : Activate ADMIN
adminRouter.patch(
  "/:adminId/activate",
  validate({
    params: adminIdParamSchema,
    body: adminStatusReasonSchema,
  }),
  activateAdminController
);

export default adminRouter;
