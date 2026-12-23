import prisma from "../config/db.js";
import type { Prisma } from "../../generated/prisma/client.js";

type Db = Prisma.TransactionClient | typeof prisma;

export const getMessagingSettings = (db: Db = prisma) =>
  db.messagingSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });

export const updateMessagingSettings = (data: Prisma.MessagingSettingsUpdateInput) =>
  prisma.messagingSettings.upsert({
    where: { id: 1 },
    create: { id: 1, ...(data as Prisma.MessagingSettingsCreateInput) },
    update: data,
  });

// ---- Templates ----

export const templateSelect = {
  id: true,
  name: true,
  language: true,
  category: true,
  status: true,
  purpose: true,
  headerText: true,
  bodyText: true,
  footerText: true,
  exampleValues: true,
  providerTemplateId: true,
  rejectionReason: true,
  submittedAt: true,
  lastSyncedAt: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, name: true } },
  _count: { select: { logs: true } },
} satisfies Prisma.MessageTemplateSelect;

export const findTemplates = (where: Prisma.MessageTemplateWhereInput) =>
  prisma.messageTemplate.findMany({ where, select: templateSelect, orderBy: [{ purpose: "asc" }, { name: "asc" }] });

export const findTemplateById = (id: string) =>
  prisma.messageTemplate.findUnique({ where: { id }, select: templateSelect });

export const findApprovedTemplateForPurpose = (purpose: string) =>
  prisma.messageTemplate.findFirst({ where: { purpose, status: "APPROVED" } });

// ---- Logs ----

export const createMessageLog = (data: Prisma.MessageLogUncheckedCreateInput) =>
  prisma.messageLog.create({ data });

export const updateMessageLog = (id: string, data: Prisma.MessageLogUncheckedUpdateInput) =>
  prisma.messageLog.update({ where: { id }, data });

export const messageLogSelect = {
  id: true,
  templateName: true,
  purpose: true,
  category: true,
  recipient: true,
  variables: true,
  status: true,
  providerMessageId: true,
  errorCode: true,
  errorMessage: true,
  billable: true,
  pricingCategory: true,
  cost: true,
  sentAt: true,
  deliveredAt: true,
  readAt: true,
  failedAt: true,
  createdAt: true,
  admin: { select: { id: true, name: true, adminProfile: { select: { businessName: true } } } },
  branch: { select: { id: true, name: true } },
  sentBy: { select: { id: true, name: true } },
} satisfies Prisma.MessageLogSelect;

export const findMessageLogPage = async (where: Prisma.MessageLogWhereInput, skip: number, take: number) => {
  const [rows, total] = await Promise.all([
    prisma.messageLog.findMany({ where, select: messageLogSelect, orderBy: { createdAt: "desc" }, skip, take }),
    prisma.messageLog.count({ where }),
  ]);
  return { rows, total };
};

export const groupMessagesByStatus = (where: Prisma.MessageLogWhereInput) =>
  prisma.messageLog.groupBy({ by: ["status"], where, _count: { _all: true }, _sum: { cost: true } });

export const groupMessagesByPurpose = (where: Prisma.MessageLogWhereInput) =>
  prisma.messageLog.groupBy({ by: ["purpose", "status"], where, _count: { _all: true } });

export const groupMessagesByTenant = (where: Prisma.MessageLogWhereInput) =>
  prisma.messageLog.groupBy({ by: ["adminId", "status"], where, _count: { _all: true }, _sum: { cost: true } });

export const findMessagesForDailySeries = (where: Prisma.MessageLogWhereInput) =>
  prisma.messageLog.findMany({ where, select: { createdAt: true, status: true }, take: 50_000 });

export const findTenantsByIds = (ids: string[]) =>
  prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, email: true, phone: true, adminProfile: { select: { businessName: true } } },
  });
