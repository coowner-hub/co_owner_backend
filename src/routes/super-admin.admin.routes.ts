
import { Router } from "express";

import { authenticate, requirePasswordChangeComplete } from "../middlewares/auth.middleware.js";
import { authorizeRoles } from "../middlewares/authorize-roles.middleware.js";
import { UserRole } from "../constants/roles.js";

import  validate  from "../middlewares/validate.middleware.js";
import { createAdminSchema } from "../schemas/super-admin.admin.schema.js";
import { createAdminController } from "../controllers/super-admin.admin.controller.js";

const adminRouter = Router();

adminRouter.post(
  "/",
  authenticate,
  requirePasswordChangeComplete,
  authorizeRoles(UserRole.SUPER_ADMIN),
  validate({ body: createAdminSchema }),
  createAdminController
);

export default adminRouter;
