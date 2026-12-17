import { Router } from "express";
import { getBusinessTypesController } from "../controllers/business-type.controller.js";
import { authenticate, requirePasswordChangeComplete } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../middlewares/require-permission.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";

const businessTypeRouter = Router();

businessTypeRouter.get("/", authenticate,requirePasswordChangeComplete,requirePermission(PermissionArea.TENANTS, PermissionLevel.VIEW),getBusinessTypesController);

export default businessTypeRouter;