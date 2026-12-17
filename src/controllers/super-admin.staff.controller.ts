import type { Request } from "express";

import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import {
  activateStaff,
  createStaff,
  getRolePermissions,
  getStaff,
  listStaff,
  suspendStaff,
  updateStaff,
} from "../services/super-admin.staff.service.js";
import {
  getAuditContext,
  recordAudit,
  type AuditChanges,
} from "../services/audit-log.service.js";
import type {
  CreateStaffBody,
  StaffListQuery,
  StaffStatusReasonBody,
  UpdateStaffBody,
} from "../schemas/super-admin.staff.schema.js";

const requireUserId = (req: Request): string => {
  if (!req.user) {
    throw new UnauthorizedError("Authentication required");
  }

  return req.user.id;
};

const staffIdParam = (req: Request): string =>
  (req.params as { staffId: string }).staffId;

export const listStaffController = asyncHandler(async (req, res) => {
  const result = await listStaff(req.query as unknown as StaffListQuery);

  sendResponse(res, HttpStatus.OK, {
    message: "Staff fetched successfully",
    data: result.items,
    meta: { ...result.meta },
  });
});

export const getRolePermissionsController = asyncHandler(async (_req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Role permissions fetched successfully",
    data: getRolePermissions(),
  });
});

export const getStaffController = asyncHandler(async (req, res) => {
  const staff = await getStaff(staffIdParam(req));

  sendResponse(res, HttpStatus.OK, {
    message: "Staff member fetched successfully",
    data: staff,
  });
});

export const createStaffController = asyncHandler(async (req, res) => {
  const actorId = requireUserId(req);
  const body = req.body as CreateStaffBody;

  const staff = await createStaff(body, actorId);

  await recordAudit(getAuditContext(req), {
    action: AuditAction.STAFF_CREATED,
    entity: AuditEntity.USER,
    entityId: staff.id,
    targetLabel: staff.name,
    summary: `Created as ${staff.platformRole}`,
  });

  sendResponse(res, HttpStatus.CREATED, {
    message: "Staff member created successfully",
    data: staff,
  });
});

export const updateStaffController = asyncHandler(async (req, res) => {
  const actorId = requireUserId(req);
  const body = req.body as UpdateStaffBody;

  const { before, after, isRoleChange } = await updateStaff(
    staffIdParam(req),
    body,
    actorId
  );

  const changes: AuditChanges = {};
  for (const field of ["name", "phone", "platformRole"] as const) {
    if (body[field] !== undefined && before[field] !== after[field]) {
      changes[field] = { from: before[field], to: after[field] };
    }
  }

  if (Object.keys(changes).length > 0) {
    await recordAudit(getAuditContext(req), {
      action: isRoleChange
        ? AuditAction.STAFF_ROLE_CHANGED
        : AuditAction.STAFF_UPDATED,
      entity: AuditEntity.USER,
      entityId: after.id,
      targetLabel: after.name,
      summary: isRoleChange
        ? `${before.platformRole} to ${after.platformRole}`
        : `Updated ${Object.keys(changes).join(", ")}`,
      changes,
    });
  }

  sendResponse(res, HttpStatus.OK, {
    message: "Staff member updated successfully",
    data: after,
  });
});

export const suspendStaffController = asyncHandler(async (req, res) => {
  const actorId = requireUserId(req);
  const { reason } = req.body as StaffStatusReasonBody;

  const staff = await suspendStaff(staffIdParam(req), reason, actorId);

  await recordAudit(getAuditContext(req), {
    action: AuditAction.STAFF_SUSPENDED,
    entity: AuditEntity.USER,
    entityId: staff.id,
    targetLabel: staff.name,
    summary: reason,
  });

  sendResponse(res, HttpStatus.OK, {
    message: "Staff member suspended successfully",
    data: staff,
  });
});

export const activateStaffController = asyncHandler(async (req, res) => {
  requireUserId(req);
  const { reason } = req.body as StaffStatusReasonBody;

  const staff = await activateStaff(staffIdParam(req), reason);

  await recordAudit(getAuditContext(req), {
    action: AuditAction.STAFF_ACTIVATED,
    entity: AuditEntity.USER,
    entityId: staff.id,
    targetLabel: staff.name,
    summary: reason,
  });

  sendResponse(res, HttpStatus.OK, {
    message: "Staff member activated successfully",
    data: staff,
  });
});
