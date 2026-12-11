
import { hashPassword } from "../utils/password.js";
import { createAdminWithBranch } from "../repositories/super-admin.admin.repository.js";
import ConflictError from "../utils/errors/conflict-error.js";
import type { CreateAdminBody } from "../schemas/super-admin.admin.schema.js";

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
