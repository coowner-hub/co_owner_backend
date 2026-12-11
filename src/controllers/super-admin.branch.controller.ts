import asyncHandler from "../utils/async-handler.js";
import  sendResponse  from "../utils/api-response.js";

import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import BadRequestError from "../utils/errors/bad-request-error.js";

import { createBranch, getAdminBranches } from "../services/super-admin.branch.service.js";

import type { CreateBranchBody } from "../schemas/super-admin.branch.schema.js";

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