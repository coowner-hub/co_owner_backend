import type { Request } from "express";

import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import { auditTenantAction, getAuditContext, recordAudit } from "../services/audit-log.service.js";
import {
  deleteTenant,
  endImpersonation,
  exportTenantData,
  listImpersonations,
  startImpersonation,
} from "../services/tenant-danger.service.js";
import type { DeleteTenantBody, ImpersonateBody } from "../schemas/tenant-danger.schema.js";

const param = (req: Request, name: string) => (req.params as Record<string, string>)[name]!;

const actor = (req: Request) => {
  if (!req.user) throw new UnauthorizedError("Authentication required");
  return req.user;
};

export const impersonateTenantController = asyncHandler(async (req, res) => {
  const adminId = param(req, "adminId");
  const { reason } = req.body as ImpersonateBody;
  const context = getAuditContext(req);
  const result = await startImpersonation(adminId, reason, {
    id: actor(req).id,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
  });

  await auditTenantAction(context, AuditAction.TENANT_IMPERSONATED, adminId, {
    summary: reason,
    metadata: { impersonationId: result.impersonation.id, expiresAt: result.impersonation.expiresAt },
  });

  sendResponse(res, HttpStatus.CREATED, {
    message: "Read-only session as the tenant started. Use the access token in the tenant app",
    data: result,
  });
});

export const listImpersonationsController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "View-as-tenant sessions fetched",
    data: await listImpersonations(param(req, "adminId")),
  });
});

export const endImpersonationController = asyncHandler(async (req, res) => {
  const session = await endImpersonation(param(req, "impersonationId"));

  await recordAudit(getAuditContext(req), {
    action: AuditAction.IMPERSONATION_ENDED,
    entity: AuditEntity.IMPERSONATION_SESSION,
    entityId: session.id,
    adminId: session.adminId,
  });

  sendResponse(res, HttpStatus.OK, { message: "Session ended", data: { id: session.id, endedAt: session.endedAt } });
});

export const exportTenantDataController = asyncHandler(async (req, res) => {
  const adminId = param(req, "adminId");
  const { tenant, data, counts } = await exportTenantData(adminId);

  await auditTenantAction(getAuditContext(req), AuditAction.TENANT_DATA_EXPORTED, adminId, { metadata: counts });

  const slug = (tenant.adminProfile?.businessName ?? tenant.name).replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="koowner-${slug}-${new Date().toISOString().slice(0, 10)}.json"`);
  res.status(HttpStatus.OK).send(JSON.stringify(data, null, 2));
});

export const deleteTenantController = asyncHandler(async (req, res) => {
  const adminId = param(req, "adminId");
  const body = req.body as DeleteTenantBody;
  const result = await deleteTenant(adminId, body);

  await recordAudit(getAuditContext(req), {
    action: AuditAction.TENANT_DELETED,
    entity: AuditEntity.USER,
    entityId: adminId,
    adminId,
    targetLabel: result.tenant.businessName,
    summary: body.reason,
    metadata: { ...result, tenant: { name: result.tenant.name, email: result.tenant.email } },
  });

  sendResponse(res, HttpStatus.OK, {
    message:
      result.autopayNeedsAttention.length > 0
        ? "Tenant deleted. Some autopay mandates could not be cancelled: cancel them in the Razorpay dashboard"
        : "Tenant deleted",
    data: result,
  });
});
