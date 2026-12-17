import { Router } from "express";

import {
  authenticate,
  requirePasswordChangeComplete,
} from "../middlewares/auth.middleware.js";
import { requirePermission } from "../middlewares/require-permission.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";
import validate from "../middlewares/validate.middleware.js";
import {
  auditLogExportQuerySchema,
  auditLogListQuerySchema,
} from "../schemas/audit-log.schema.js";
import {
  exportAuditLogsController,
  getAuditLogFiltersController,
  listAuditLogsController,
} from "../controllers/audit-log.controller.js";

// Mounted at /api/v1/super-admin/audit-logs
// Read-only by design: there are no routes to edit or delete audit entries.
const auditLogRouter = Router();

auditLogRouter.use(
  authenticate,
  requirePasswordChangeComplete,
  requirePermission(PermissionArea.AUDIT_LOG, PermissionLevel.VIEW)
);

auditLogRouter.get(
  "/",
  validate({ query: auditLogListQuerySchema }),
  listAuditLogsController
);

auditLogRouter.get("/filters", getAuditLogFiltersController);

auditLogRouter.get(
  "/export",
  validate({ query: auditLogExportQuerySchema }),
  exportAuditLogsController
);

export default auditLogRouter;
