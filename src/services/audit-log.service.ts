import type { Request } from "express";

import logger from "../config/logger.js";
import {
  AUDIT_ACTION_LABELS,
  AuditAction,
  AuditEntity,
} from "../constants/audit-actions.js";
import {
  createAuditLog,
  findAuditLogs,
  findAuditLogsForExport,
  findBranchAuditTarget,
  findPaymentAuditTarget,
  findStaffForAuditFilter,
  findTenantAuditTarget,
} from "../repositories/audit-log.repository.js";
import type {
  AuditLogExportQuery,
  AuditLogListQuery,
} from "../schemas/audit-log.schema.js";
import { toCsv } from "../utils/csv.js";
import { getPagination, getPaginationMeta } from "../utils/pagination.js";
import type { Prisma } from "../../generated/prisma/client.js";

// Who performed an action, and from where.
export interface AuditContext {
  actorId: string | null;
  ipAddress?: string;
  userAgent?: string;
}

export type AuditChanges = Record<string, { from?: unknown; to?: unknown }>;

export interface AuditEntry {
  action: AuditAction;
  entity: AuditEntity;
  entityId?: string | null;
  adminId?: string | null; // tenant the action relates to
  branchId?: string | null;
  targetLabel?: string | null;
  summary?: string | null;
  changes?: AuditChanges;
  metadata?: Record<string, unknown>;
}

// Extra details a caller can add to a tenant, branch or payment audit entry.
type AuditDetails = Pick<AuditEntry, "summary" | "changes" | "metadata">;

export const getAuditContext = (req: Request): AuditContext => ({
  actorId: req.user?.id ?? null,
  ipAddress: req.ip,
  userAgent: req.get("user-agent")?.slice(0, 500),
});

// Write one audit entry. The action has already happened, so a failure here
// is logged rather than turned into an error response.
export const recordAudit = async (
  context: AuditContext,
  entry: AuditEntry
): Promise<void> => {
  try {
    await createAuditLog({
      actorId: context.actorId,
      ipAddress: context.ipAddress,
      userAgent: context.userAgent,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      adminId: entry.adminId ?? null,
      branchId: entry.branchId ?? null,
      targetLabel: entry.targetLabel ?? null,
      summary: entry.summary ?? null,
      changes: entry.changes as Prisma.InputJsonValue | undefined,
      metadata: entry.metadata as Prisma.InputJsonValue | undefined,
    });
  } catch (error) {
    logger.error(
      { err: error, action: entry.action, entityId: entry.entityId },
      "Failed to write audit log"
    );
  }
};

// Audit an action on a tenant (admin user), labelled with the business name.
export const auditTenantAction = async (
  context: AuditContext,
  action: AuditAction,
  adminId: string,
  details: AuditDetails = {}
): Promise<void> => {
  const tenant = await findTenantAuditTarget(adminId).catch(() => null);

  await recordAudit(context, {
    action,
    entity: AuditEntity.USER,
    entityId: adminId,
    adminId,
    targetLabel: tenant?.adminProfile?.businessName ?? tenant?.name ?? null,
    ...details,
  });
};

// Audit an action on a branch, labelled with the branch name.
export const auditBranchAction = async (
  context: AuditContext,
  action: AuditAction,
  branchId: string,
  details: AuditDetails = {}
): Promise<void> => {
  const branch = await findBranchAuditTarget(branchId).catch(() => null);

  await recordAudit(context, {
    action,
    entity: AuditEntity.BRANCH,
    entityId: branchId,
    branchId,
    adminId: branch?.adminId ?? null,
    targetLabel: branch?.name ?? null,
    ...details,
  });
};

// Audit an action on a subscription payment, labelled with the branch name.
export const auditPaymentAction = async (
  context: AuditContext,
  action: AuditAction,
  paymentId: string,
  details: AuditDetails = {}
): Promise<void> => {
  const payment = await findPaymentAuditTarget(paymentId).catch(() => null);
  const branch = payment?.subscription.branch;

  await recordAudit(context, {
    action,
    entity: AuditEntity.SUBSCRIPTION_PAYMENT,
    entityId: paymentId,
    branchId: branch?.id ?? null,
    adminId: branch?.adminId ?? null,
    targetLabel: branch?.name ?? null,
    summary: payment
      ? `${payment.currency} ${payment.amount.toString()}`
      : null,
    ...details,
  });
};

// ---- Reading the audit log ----

const buildWhere = (
  query: AuditLogExportQuery
): Prisma.AuditLogWhereInput => {
  const where: Prisma.AuditLogWhereInput = {};

  if (query.actorId) where.actorId = query.actorId;
  if (query.action) where.action = query.action;
  if (query.adminId) where.adminId = query.adminId;

  if (query.from || query.to) {
    where.createdAt = {
      ...(query.from && { gte: query.from }),
      ...(query.to && { lte: query.to }),
    };
  }

  if (query.search) {
    where.OR = [
      { targetLabel: { contains: query.search, mode: "insensitive" } },
      { summary: { contains: query.search, mode: "insensitive" } },
      { entityId: query.search },
    ];
  }

  return where;
};

type AuditLogRecord = Awaited<ReturnType<typeof findAuditLogsForExport>>[number];

const actionLabel = (action: string): string =>
  AUDIT_ACTION_LABELS[action as AuditAction] ?? action;

const formatAuditLog = (log: AuditLogRecord) => ({
  id: log.id,
  createdAt: log.createdAt,
  actor: log.actor,
  action: log.action,
  actionLabel: actionLabel(log.action),
  entity: log.entity,
  entityId: log.entityId,
  targetLabel: log.targetLabel,
  summary: log.summary,
  changes: log.changes,
  metadata: log.metadata,
  adminId: log.adminId,
  branchId: log.branchId,
  ipAddress: log.ipAddress,
  userAgent: log.userAgent,
});

export const listAuditLogs = async (query: AuditLogListQuery) => {
  const { page, limit, skip } = getPagination(query);

  const { logs, total } = await findAuditLogs(buildWhere(query), skip, limit);

  return {
    items: logs.map(formatAuditLog),
    meta: getPaginationMeta(total, page, limit),
  };
};

// History of one kind of record (e.g. plans), newest first.
export const listAuditLogsForEntities = async (
  entities: AuditEntity[],
  pagination: { page?: number; limit?: number }
) => {
  const { page, limit, skip } = getPagination(pagination);

  const { logs, total } = await findAuditLogs(
    { entity: { in: entities } },
    skip,
    limit
  );

  return {
    items: logs.map(formatAuditLog),
    meta: getPaginationMeta(total, page, limit),
  };
};

export const getAuditLogFilters = async () => {
  const staff = await findStaffForAuditFilter();

  return {
    actions: Object.values(AuditAction).map((value) => ({
      value,
      label: AUDIT_ACTION_LABELS[value],
    })),
    staff,
  };
};

export const MAX_AUDIT_EXPORT_ROWS = 10_000;

export const exportAuditLogsCsv = async (query: AuditLogExportQuery) => {
  const logs = await findAuditLogsForExport(
    buildWhere(query),
    MAX_AUDIT_EXPORT_ROWS
  );

  const csv = toCsv(
    [
      "Time",
      "Staff",
      "Staff email",
      "Staff role",
      "Action",
      "Target",
      "Change",
      "Entity",
      "Entity ID",
      "IP address",
    ],
    logs.map((log) => [
      log.createdAt,
      log.actor?.name,
      log.actor?.email,
      log.actor?.platformRole,
      actionLabel(log.action),
      log.targetLabel,
      log.summary,
      log.entity,
      log.entityId,
      log.ipAddress,
    ])
  );

  return { csv, rowCount: logs.length };
};
