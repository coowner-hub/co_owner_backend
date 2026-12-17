import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import {
  exportAuditLogsCsv,
  getAuditContext,
  getAuditLogFilters,
  listAuditLogs,
  recordAudit,
} from "../services/audit-log.service.js";
import type {
  AuditLogExportQuery,
  AuditLogListQuery,
} from "../schemas/audit-log.schema.js";

export const listAuditLogsController = asyncHandler(async (req, res) => {
  const result = await listAuditLogs(req.query as unknown as AuditLogListQuery);

  sendResponse(res, HttpStatus.OK, {
    message: "Audit logs fetched successfully",
    data: result.items,
    meta: { ...result.meta },
  });
});

export const getAuditLogFiltersController = asyncHandler(async (_req, res) => {
  const filters = await getAuditLogFilters();

  sendResponse(res, HttpStatus.OK, {
    message: "Audit log filters fetched successfully",
    data: filters,
  });
});

export const exportAuditLogsController = asyncHandler(async (req, res) => {
  const query = req.query as unknown as AuditLogExportQuery;

  const { csv, rowCount } = await exportAuditLogsCsv(query);

  // Exports are themselves audited.
  await recordAudit(getAuditContext(req), {
    action: AuditAction.AUDIT_LOG_EXPORTED,
    entity: AuditEntity.AUDIT_LOG,
    targetLabel: "Audit log",
    summary: `${rowCount} rows, CSV`,
    metadata: { filters: query },
  });

  const fileName = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;

  res
    .status(HttpStatus.OK)
    .setHeader("Content-Type", "text/csv; charset=utf-8")
    .setHeader("Content-Disposition", `attachment; filename="${fileName}"`)
    .send(csv);
});
