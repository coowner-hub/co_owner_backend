import asyncHandler from "../utils/async-handler.js";
import  sendResponse  from "../utils/api-response.js";
import { Request , Response } from "express";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import BadRequestError from "../utils/errors/bad-request-error.js";

import { activateBranchService, createBranch, getAdminBranches, getBranchDetailsService, suspendBranchService, updateBranchService } from "../services/super-admin.branch.service.js";

import type { CreateBranchBody, UpdateBranchBody } from "../schemas/super-admin.branch.schema.js";
import { AuditAction } from "../constants/audit-actions.js";
import { auditBranchAction, getAuditContext } from "../services/audit-log.service.js";

export const createBranchController = asyncHandler(
  async (req, res) => {
    if (!req.user) {
      throw new UnauthorizedError("Authentication required");
    }

    const adminId = req.params.adminId;

    if (typeof adminId !== "string") {
      throw new BadRequestError("Invalid admin ID");
    }

    const body = req.body as CreateBranchBody;

    const result = await createBranch(
      adminId,
      body,
      req.user.id
    );

    await auditBranchAction(getAuditContext(req), AuditAction.BRANCH_CREATED, result.branch.id, {
      summary: `Plan ${result.plan.name}`,
    });

    sendResponse(res, 201, {
      message: "Branch created successfully",
      data: result,
    });
  }
);


export const getAdminBranchesController = asyncHandler(async (req, res) => {
  const adminId = req.params.adminId;

  if (typeof adminId !== "string") {
    throw new BadRequestError("Invalid admin ID");
  }

  const result = await getAdminBranches(adminId);

  sendResponse(res, 200, {
    message: "Admin branches fetched successfully",
    data: result,
  });
});


export const getBranchDetailsController = asyncHandler(
  async (req: Request, res: Response) => {
    const { branchId } = req.params as {branchId : string};

    const branch = await getBranchDetailsService(branchId);

    return sendResponse(res, 200, {message : "Branch details fetched successfully", data : branch});
  }
);

export const updateBranchController = asyncHandler(
  async (req: Request, res: Response) => {
    const { branchId } = req.params as {branchId : string};
    const body = req.body as UpdateBranchBody;

    const branch = await updateBranchService(branchId, body);

    await auditBranchAction(getAuditContext(req), AuditAction.BRANCH_UPDATED, branchId, {
      summary: `Updated ${Object.keys(body).join(", ")}`,
    });

    return sendResponse(res, 200, {message :"Branch updated successfully", data : branch});
  }
);

export const suspendBranchController = asyncHandler(
  async (req: Request, res: Response) => {
    const { branchId } = req.params as {branchId : string};

    const branch = await suspendBranchService(branchId);

    await auditBranchAction(getAuditContext(req), AuditAction.BRANCH_SUSPENDED, branchId);

    return sendResponse(res, 200, {message : "Branch suspended successfully", data : branch});
  }
);

export const activateBranchController = asyncHandler(
  async (req: Request, res: Response) => {
    const { branchId } = req.params as {branchId : string};

    const branch = await activateBranchService(branchId);

    await auditBranchAction(getAuditContext(req), AuditAction.BRANCH_ACTIVATED, branchId);

    return sendResponse(res, 200, {message : "Branch activated successfully", data : branch});
  }
);