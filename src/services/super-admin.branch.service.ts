import {
  createBranchForAdmin,
  getBranchById,
  getBranchesByAdmin,
  updateBranchDetails,
  updateBranchStatus,
} from "../repositories/super-admin.branch.repository.js";

import ConflictError from "../utils/errors/conflict-error.js";

import type { CreateBranchBody } from "../schemas/super-admin.branch.schema.js";
import { UpdateBranchInput } from "../types/super-admin.branch.types.js";

export const createBranch = async (
  adminId: string,
  body: CreateBranchBody,
  superAdminId: string
) => {
  try {
    return await createBranchForAdmin({
      ...body,
      adminId,
      createdById: superAdminId,
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new ConflictError(
        "Branch code already exists for this admin"
      );
    }

    throw error;
  }
};



export const getAdminBranches = async (adminId: string) => {
  return getBranchesByAdmin(adminId);
};


export const getBranchDetailsService = async (
  branchId: string
) => {
  return getBranchById(branchId);
};

export const updateBranchService = async (
  branchId: string,
  input: UpdateBranchInput
) => {
  try {
    return await updateBranchDetails(branchId, input);
  } catch (error: any) {
    if (error.code === "P2002") {
      throw new ConflictError(
        "Branch code already exists for this admin"
      );
    }

    throw error;
  }
};

export const suspendBranchService = async (
  branchId: string
) => {
  return updateBranchStatus(branchId, "SUSPENDED");
};

export const activateBranchService = async (
  branchId: string
) => {
  return updateBranchStatus(branchId, "ACTIVE");
};