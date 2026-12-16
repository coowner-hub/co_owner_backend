import asyncHandler from "../utils/async-handler.js";
import  sendResponse  from "../utils/api-response.js";
import { Request , Response } from "express";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import BadRequestError from "../utils/errors/bad-request-error.js";

import { activateBranchService, createBranch, getAdminBranches, getBranchDetailsService, suspendBranchService, updateBranchService } from "../services/super-admin.branch.service.js";

import type { CreateBranchBody, UpdateBranchBody } from "../schemas/super-admin.branch.schema.js";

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

    return sendResponse(res, 200, {message :"Branch updated successfully", data : branch});
  }
);

export const suspendBranchController = asyncHandler(
  async (req: Request, res: Response) => {
    const { branchId } = req.params as {branchId : string};

    const branch = await suspendBranchService(branchId);

    return sendResponse(res, 200, {message : "Branch suspended successfully", data : branch});
  }
);

export const activateBranchController = asyncHandler(
  async (req: Request, res: Response) => {
    const { branchId } = req.params as {branchId : string};

    const branch = await activateBranchService(branchId);

    return sendResponse(res, 200, {message : "Branch activated successfully", data : branch});
  }
);