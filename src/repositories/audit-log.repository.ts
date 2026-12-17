import prisma from "../config/db.js";
import { UserRole } from "../constants/roles.js";
import type { Prisma } from "../../generated/prisma/client.js";

// Audit logs are append-only: this repository deliberately has no update or delete.

export const createAuditLog = async (
  data: Prisma.AuditLogUncheckedCreateInput
) => {
  return prisma.auditLog.create({
    data,
    select: { id: true },
  });
};

const auditLogSelect = {
  id: true,
  action: true,
  entity: true,
  entityId: true,
  targetLabel: true,
  summary: true,
  changes: true,
  metadata: true,
  ipAddress: true,
  userAgent: true,
  adminId: true,
  branchId: true,
  createdAt: true,
  actor: {
    select: {
      id: true,
      name: true,
      email: true,
      platformRole: true,
    },
  },
} satisfies Prisma.AuditLogSelect;

export const findAuditLogs = async (
  where: Prisma.AuditLogWhereInput,
  skip: number,
  take: number
) => {
  const [logs, total] = await prisma.$transaction([
    prisma.auditLog.findMany({
      where,
      select: auditLogSelect,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take,
    }),
    prisma.auditLog.count({ where }),
  ]);

  return { logs, total };
};

export const findAuditLogsForExport = async (
  where: Prisma.AuditLogWhereInput,
  take: number
) => {
  return prisma.auditLog.findMany({
    where,
    select: auditLogSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
  });
};

// Staff who can appear as actors in the platform audit log.
export const findStaffForAuditFilter = async () => {
  return prisma.user.findMany({
    where: { role: UserRole.SUPER_ADMIN },
    select: { id: true, name: true, platformRole: true },
    orderBy: { name: "asc" },
  });
};

// ---- Target lookups, used to label audit entries ----

export const findTenantAuditTarget = async (adminId: string) => {
  return prisma.user.findUnique({
    where: { id: adminId },
    select: {
      id: true,
      name: true,
      adminProfile: { select: { businessName: true } },
    },
  });
};

export const findBranchAuditTarget = async (branchId: string) => {
  return prisma.branch.findUnique({
    where: { id: branchId },
    select: {
      id: true,
      name: true,
      adminId: true,
    },
  });
};

export const findPaymentAuditTarget = async (paymentId: string) => {
  return prisma.subscriptionPayment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      amount: true,
      currency: true,
      subscription: {
        select: {
          branch: {
            select: { id: true, name: true, adminId: true },
          },
        },
      },
    },
  });
};
