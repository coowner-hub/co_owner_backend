import {
  countOtherActiveSuperAdmins,
  createStaffUser,
  findStaffById,
  findStaffList,
  updateStaffStatus,
  updateStaffUser,
} from "../repositories/super-admin.staff.repository.js";
import type {
  CreateStaffBody,
  StaffListQuery,
  UpdateStaffBody,
} from "../schemas/super-admin.staff.schema.js";
import {
  PermissionArea,
  PermissionLevel,
  ROLE_PERMISSIONS,
} from "../constants/permissions.js";
import { hashPassword } from "../utils/password.js";
import { getPagination, getPaginationMeta } from "../utils/pagination.js";
import ConflictError from "../utils/errors/conflict-error.js";
import ForbiddenError from "../utils/errors/forbidden-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { PlatformRole } from "../../generated/prisma/enums.js";
import type { Prisma } from "../../generated/prisma/client.js";

const isUniqueConstraintError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === "P2002";

const getStaffOrThrow = async (staffId: string) => {
  const staff = await findStaffById(staffId);

  if (!staff) {
    throw new NotFoundError("Staff member not found");
  }

  return staff;
};

// The platform must always keep at least one active full-access super admin.
const ensureAnotherSuperAdminRemains = async (staffId: string) => {
  const others = await countOtherActiveSuperAdmins(staffId);

  if (others === 0) {
    throw new ConflictError(
      "At least one active super admin must remain on the platform"
    );
  }
};

export const listStaff = async (query: StaffListQuery) => {
  const { page, limit, skip } = getPagination(query);

  const where: Prisma.UserWhereInput = {
    ...(query.platformRole && { platformRole: query.platformRole }),
    ...(query.status && { status: query.status }),
    ...(query.search && {
      OR: [
        { name: { contains: query.search, mode: "insensitive" } },
        { email: { contains: query.search, mode: "insensitive" } },
        { phone: { contains: query.search } },
      ],
    }),
  };

  const { staff, total } = await findStaffList(where, skip, limit);

  return {
    items: staff,
    meta: getPaginationMeta(total, page, limit),
  };
};

export const getStaff = async (staffId: string) => getStaffOrThrow(staffId);

export const createStaff = async (body: CreateStaffBody, actorId: string) => {
  const passwordHash = await hashPassword(body.initialPassword);

  try {
    return await createStaffUser({
      name: body.name,
      email: body.email,
      phone: body.phone,
      platformRole: body.platformRole,
      passwordHash,
      createdById: actorId,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError("Email or phone number already exists");
    }

    throw error;
  }
};

// Returns the staff member before and after the update, for the audit log.
export const updateStaff = async (
  staffId: string,
  body: UpdateStaffBody,
  actorId: string
) => {
  const before = await getStaffOrThrow(staffId);

  const isRoleChange =
    body.platformRole !== undefined && body.platformRole !== before.platformRole;

  if (isRoleChange) {
    if (staffId === actorId) {
      throw new ForbiddenError("You cannot change your own role");
    }

    if (before.platformRole === PlatformRole.SUPER_ADMIN) {
      await ensureAnotherSuperAdminRemains(staffId);
    }
  }

  try {
    const after = await updateStaffUser(staffId, body);

    return { before, after, isRoleChange };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError("Phone number already exists");
    }

    throw error;
  }
};

export const suspendStaff = async (
  staffId: string,
  reason: string,
  actorId: string
) => {
  const staff = await getStaffOrThrow(staffId);

  if (staffId === actorId) {
    throw new ForbiddenError("You cannot suspend your own account");
  }

  if (staff.status === "SUSPENDED") {
    throw new ConflictError("Staff account is already suspended");
  }

  if (staff.platformRole === PlatformRole.SUPER_ADMIN) {
    await ensureAnotherSuperAdminRemains(staffId);
  }

  return updateStaffStatus(staffId, "SUSPENDED", reason);
};

export const activateStaff = async (staffId: string, reason: string) => {
  const staff = await getStaffOrThrow(staffId);

  if (staff.status === "ACTIVE") {
    throw new ConflictError("Staff account is already active");
  }

  return updateStaffStatus(staffId, "ACTIVE", reason);
};

const ROLE_LABELS: Record<PlatformRole, string> = {
  SUPER_ADMIN: "Super admin",
  FINANCE: "Finance",
  SUPPORT: "Support",
  READ_ONLY: "Read-only",
};

const AREA_LABELS: Record<PermissionArea, string> = {
  DASHBOARD: "Dashboard",
  TENANTS: "Tenants",
  BILLING: "Billing",
  MESSAGING: "Messaging",
  TICKETS: "Tickets",
  FEATURE_FLAGS: "Feature flags",
  AUDIT_LOG: "Audit log",
  STAFF: "Staff and roles",
};

// The permission matrix, shaped for the "Permissions by role" table.
export const getRolePermissions = () => ({
  roles: Object.values(PlatformRole).map((role) => ({
    value: role,
    label: ROLE_LABELS[role],
  })),
  levels: Object.values(PermissionLevel),
  areas: Object.values(PermissionArea).map((area) => ({
    value: area,
    label: AREA_LABELS[area],
    permissions: Object.fromEntries(
      Object.values(PlatformRole).map((role) => [
        role,
        ROLE_PERMISSIONS[role][area],
      ])
    ),
  })),
});
