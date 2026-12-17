
import type { RequestHandler } from "express";

import { activateAdmin, createAdmin, getTenants, suspendAdmin, updateAdmin } from "../services/super-admin.admin.service.js";
import type { AdminStatusReasonBody, CreateAdminBody, GetTenantsQuery, UpdateAdminBody } from "../schemas/super-admin.admin.schema.js";

import asyncHandler from "../utils/async-handler.js";
import  sendResponse  from "../utils/api-response.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import HttpStatus from "../constants/http-status.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import { AuditAction } from "../constants/audit-actions.js";
import { auditTenantAction, getAuditContext } from "../services/audit-log.service.js";

export const createAdminController: RequestHandler = asyncHandler(
  async (req, res) => {
    if (!req.user) {
      throw new UnauthorizedError("Authentication required");
    }

    const result = await createAdmin(
      req.body as CreateAdminBody,
      req.user.id
    );

    await auditTenantAction(getAuditContext(req), AuditAction.TENANT_CREATED, result.admin.id, {
      summary: `Plan ${result.plan.name}, first branch ${result.branch.name}`,
    });

    sendResponse(res, HttpStatus.CREATED, {
      message: "Admin and first branch created successfully",
      data: result,
    });
  }
);

export const getTenantsController: RequestHandler = asyncHandler(
  async (req, res) => {
    const { businessType } = req.query as GetTenantsQuery;

    const result = await getTenants(businessType);

    sendResponse(res, HttpStatus.OK, {
      message: "Tenants fetched successfully",
      data: result,
    });
  }
);




export const updateAdminController = asyncHandler(async (req, res) => {
  const adminId = req.params.adminId;

  if (typeof adminId !== "string") {
    throw new BadRequestError("Invalid admin ID");
  }

  const body = req.body as UpdateAdminBody;

  const result = await updateAdmin(adminId, body);

  await auditTenantAction(getAuditContext(req), AuditAction.TENANT_UPDATED, adminId, {
    summary: `Updated ${Object.keys(body).join(", ")}`,
  });

  sendResponse(res, 200, {
    message: "Admin details updated successfully",
    data: result,
  });
});




export const suspendAdminController = asyncHandler(async (req, res) => {
  const adminId = req.params.adminId;

  if (typeof adminId !== "string") {
    throw new BadRequestError("Invalid admin ID");
  }

  const body = req.body as AdminStatusReasonBody;

  const result = await suspendAdmin(adminId, body.reason);

  await auditTenantAction(getAuditContext(req), AuditAction.TENANT_SUSPENDED, adminId, {
    summary: body.reason,
  });

  sendResponse(res, 200, {
    message: "Admin account suspended successfully",
    data: result,
  });
});

export const activateAdminController = asyncHandler(async (req, res) => {
  const adminId = req.params.adminId;

  if (typeof adminId !== "string") {
    throw new BadRequestError("Invalid admin ID");
  }

  const body = req.body as AdminStatusReasonBody;

  const result = await activateAdmin(adminId, body.reason);

  await auditTenantAction(getAuditContext(req), AuditAction.TENANT_ACTIVATED, adminId, {
    summary: body.reason,
  });

  sendResponse(res, 200, {
    message: "Admin account activated successfully",
    data: result,
  });
});