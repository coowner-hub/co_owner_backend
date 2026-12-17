import prisma from "../config/db.js";
import { UserRole } from "../constants/roles.js";
import type {
  PlatformRole,
  Prisma,
  UserStatus,
} from "../../generated/prisma/client.js";

// Platform staff are users with role = SUPER_ADMIN; platformRole sets their permissions.
const staffBaseWhere = {
  role: UserRole.SUPER_ADMIN,
  deletedAt: null,
} satisfies Prisma.UserWhereInput;

const staffSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  platformRole: true,
  status: true,
  statusReason: true,
  mustChangePassword: true,
  lastLoginAt: true,
  lastActiveAt: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.UserSelect;

export const findStaffList = async (
  where: Prisma.UserWhereInput,
  skip: number,
  take: number
) => {
  const fullWhere = { AND: [staffBaseWhere, where] };

  const [staff, total] = await prisma.$transaction([
    prisma.user.findMany({
      where: fullWhere,
      select: staffSelect,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip,
      take,
    }),
    prisma.user.count({ where: fullWhere }),
  ]);

  return { staff, total };
};

export const findStaffById = async (staffId: string) => {
  return prisma.user.findFirst({
    where: { ...staffBaseWhere, id: staffId },
    select: staffSelect,
  });
};

interface CreateStaffInput {
  name: string;
  email: string;
  phone?: string;
  platformRole: PlatformRole;
  passwordHash: string;
  createdById: string;
}

export const createStaffUser = async (input: CreateStaffInput) => {
  return prisma.user.create({
    data: {
      ...input,
      role: UserRole.SUPER_ADMIN,
      status: "ACTIVE",
      mustChangePassword: true,
    }, 
    select: staffSelect,
  });
};

interface UpdateStaffInput {
  name?: string;
  phone?: string | null;
  platformRole?: PlatformRole;
}

export const updateStaffUser = async (
  staffId: string,
  input: UpdateStaffInput
) => {
  return prisma.user.update({
    where: { id: staffId },
    data: input,
    select: staffSelect,
  });
};

// Active staff with full access, other than `excludeStaffId`.
export const countOtherActiveSuperAdmins = async (excludeStaffId: string) => {
  return prisma.user.count({
    where: {
      ...staffBaseWhere,
      id: { not: excludeStaffId },
      platformRole: "SUPER_ADMIN",
      status: "ACTIVE",
    },
  });
};

// Change status; suspending also signs the staff member out of every device.
export const updateStaffStatus = async (
  staffId: string,
  status: UserStatus,
  reason: string | null
) => {
  return prisma.$transaction(async (tx) => {
    if (status !== "ACTIVE") {
      await tx.refreshToken.updateMany({
        where: { userId: staffId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    return tx.user.update({
      where: { id: staffId },
      data: { status, statusReason: reason },
      select: staffSelect,
    });
  });
};
