
import { hashPassword } from "../utils/password.js";
import {
  createAdminWithBranch,
  findAllTenants,
  updateAdminDetails,
} from "../repositories/super-admin.admin.repository.js";
import ConflictError from "../utils/errors/conflict-error.js";
import type { CreateAdminBody, UpdateAdminBody } from "../schemas/super-admin.admin.schema.js";
import type { BusinessType } from "../../generated/prisma/client.js";

export const createAdmin = async (
  body: CreateAdminBody,
  superAdminId: string
) => {
  const passwordHash = await hashPassword(body.initialPassword);

  try {
    const result = await createAdminWithBranch({
      ...body,
      passwordHash,
      createdById: superAdminId,
    });

    return result;
  } catch (error) {
    // Handle unique email, phone, or branch-code conflicts.
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new ConflictError(
        "Email, phone number, or branch code already exists"
      );
    }

    throw error;
  }
};

export const getTenants = async (businessType?: BusinessType) => {
  return findAllTenants(businessType);
};



export const updateAdmin = async (
  adminId: string,
  body: UpdateAdminBody
) => {
  try {
    return await updateAdminDetails(adminId, body);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new ConflictError("Email or phone number already exists");
    }

    throw error;
  }
};


import { updateAdminStatus } from "../repositories/super-admin.admin.repository.js";

export const suspendAdmin = async (
  adminId: string,
  reason: string
) => {
  return updateAdminStatus(adminId, "SUSPENDED", reason);
};

export const activateAdmin = async (
  adminId: string,
  reason: string
) => {
  return updateAdminStatus(adminId, "ACTIVE", reason);
};