import { Router } from "express";
import { getBusinessTypesController } from "../controllers/business-type.controller.js";
import { authenticate, requirePasswordChangeComplete } from "../middlewares/auth.middleware.js";
import { authorizeRoles } from "../middlewares/authorize-roles.middleware.js";
import { UserRole } from "../constants/roles.js";

const businessTypeRouter = Router();

businessTypeRouter.get("/", authenticate,authorizeRoles(UserRole.SUPER_ADMIN),requirePasswordChangeComplete,getBusinessTypesController);

export default businessTypeRouter;