
import { Router } from "express";

import { authenticate, requirePasswordChangeComplete } from "../middlewares/auth.middleware.js";
import { authorizeRoles } from "../middlewares/authorize-roles.middleware.js";
import { UserRole } from "../constants/roles.js";

import  validate  from "../middlewares/validate.middleware.js";
import { createAdminSchema } from "../schemas/super-admin.admin.schema.js";
import { createAdminController } from "../controllers/super-admin.admin.controller.js";
import { adminIdParamSchema, createBranchSchema } from "../schemas/super-admin.branch.schema.js";
import { createBranchController, getAdminBranchesController } from "../controllers/super-admin.branch.controller.js";

const adminRouter = Router();

adminRouter.use(
  authenticate,
  requirePasswordChangeComplete,
  authorizeRoles(UserRole.SUPER_ADMIN)
);

adminRouter.post(
  "/",
  validate({ body: createAdminSchema }),
  createAdminController
);


adminRouter.post(
  "/:adminId/branches",
  validate({
    params: adminIdParamSchema,
    body: createBranchSchema,
  }),
  createBranchController
);

adminRouter.get(
  "/:adminId/branches",
  validate({ params: adminIdParamSchema }),
  getAdminBranchesController
);

export default adminRouter;
