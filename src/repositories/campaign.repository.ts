import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { CampaignAudience, MarketingCampaign } from "../../generated/prisma/client.js";
import { CAMPAIGN_PURPOSE } from "../constants/campaigns.js";

type Db = Prisma.TransactionClient | typeof prisma;

// ---- Tenant marketing settings ----

export const findTenantMessagingSettings = (adminId: string) =>
  prisma.tenantMessagingSettings.findUnique({
    where: { adminId },
    include: { pausedBy: { select: { id: true, name: true } } },
  });

export const findTenantMessagingSettingsFor = (adminIds: string[]) =>
  prisma.tenantMessagingSettings.findMany({ where: { adminId: { in: adminIds } } });

export const upsertTenantMessagingSettings = (
  adminId: string,
  data: Omit<Prisma.TenantMessagingSettingsUncheckedCreateInput, "adminId">,
  db: Db = prisma
) =>
  db.tenantMessagingSettings.upsert({
    where: { adminId },
    create: { adminId, ...data },
    update: data,
  });

export const addTenantCredit = (adminId: string, amount: Prisma.Decimal, db: Db = prisma) =>
  db.tenantMessagingSettings.upsert({
    where: { adminId },
    create: { adminId, creditBalance: amount },
    update: { creditBalance: { increment: amount } },
  });

// ---- Tenants ----

export const findTenantForCampaigns = (adminId: string) =>
  prisma.user.findFirst({
    where: { id: adminId, role: "ADMIN", deletedAt: null },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      status: true,
      adminProfile: { select: { businessName: true, state: true, industry: { select: { code: true, name: true } } } },
    },
  });

export const findTenantsBasic = (where: Prisma.UserWhereInput) =>
  prisma.user.findMany({
    where: { role: "ADMIN", deletedAt: null, ...where },
    select: {
      id: true,
      name: true,
      email: true,
      adminProfile: { select: { businessName: true, industry: { select: { code: true, name: true } } } },
    },
  });

export const findBranchOfTenant = (branchId: string, adminId: string) =>
  prisma.branch.findFirst({ where: { id: branchId, adminId, deletedAt: null }, select: { id: true, name: true, state: true } });

// ---- Campaigns ----

export const campaignInclude = {
  admin: {
    select: {
      id: true,
      name: true,
      email: true,
      adminProfile: { select: { businessName: true, industry: { select: { code: true, name: true } } } },
    },
  },
  branch: { select: { id: true, name: true, code: true } },
  template: { select: { id: true, name: true, status: true, rejectionReason: true } },
  reviewedBy: { select: { id: true, name: true } },
  markedPaidBy: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.MarketingCampaignInclude;

export type CampaignRecord = Prisma.MarketingCampaignGetPayload<{ include: typeof campaignInclude }>;

export const createCampaign = (data: Prisma.MarketingCampaignUncheckedCreateInput) =>
  prisma.marketingCampaign.create({ data, include: campaignInclude });

export const updateCampaign = (id: string, data: Prisma.MarketingCampaignUncheckedUpdateInput, db: Db = prisma) =>
  db.marketingCampaign.update({ where: { id }, data, include: campaignInclude });

// Moves a campaign only if it is still in one of `from` (guards double clicks
// and two processes). Returns how many rows changed.
export const transitionCampaign = async (
  id: string,
  from: MarketingCampaign["status"][],
  data: Prisma.MarketingCampaignUncheckedUpdateManyInput,
  db: Db = prisma
) => (await db.marketingCampaign.updateMany({ where: { id, status: { in: from } }, data })).count;

export const findCampaignById = (id: string) =>
  prisma.marketingCampaign.findUnique({ where: { id }, include: campaignInclude });

export const findCampaignByLinkId = (gatewayLinkId: string) =>
  prisma.marketingCampaign.findUnique({ where: { gatewayLinkId } });

export const findCampaignPage = (
  where: Prisma.MarketingCampaignWhereInput,
  orderBy: Prisma.MarketingCampaignOrderByWithRelationInput[],
  skip: number,
  take: number
) =>
  prisma.$transaction([
    prisma.marketingCampaign.findMany({ where, orderBy, skip, take, include: campaignInclude }),
    prisma.marketingCampaign.count({ where }),
  ]);

export const findCampaigns = (where: Prisma.MarketingCampaignWhereInput, orderBy: Prisma.MarketingCampaignOrderByWithRelationInput[], take?: number) =>
  prisma.marketingCampaign.findMany({ where, orderBy, include: campaignInclude, ...(take && { take }) });

export const countCampaigns = (where: Prisma.MarketingCampaignWhereInput) => prisma.marketingCampaign.count({ where });

export const countReviewedCampaigns = async (adminId: string) => {
  const rows = await prisma.marketingCampaign.groupBy({
    by: ["status"],
    where: { adminId, reviewedAt: { not: null } },
    _count: { _all: true },
  });
  const rejected = rows.find((row) => row.status === "REJECTED")?._count._all ?? 0;
  const total = rows.reduce((sum, row) => sum + row._count._all, 0);
  return { approved: total - rejected, rejected };
};

export const findDueCampaigns = (now: Date) =>
  prisma.marketingCampaign.findMany({
    where: { OR: [{ status: "SCHEDULED", sendAt: { lte: now } }, { status: "SENDING" }] },
    orderBy: { sendAt: "asc" },
    take: 20,
  });

// ---- Audience ----

export interface AudienceSpec {
  adminId: string;
  branchId?: string | null;
  audience: CampaignAudience;
  audienceDays?: number | null;
  audienceMinVisits?: number | null;
}

export interface AudienceCustomer {
  id: string;
  name: string;
  phone: string;
  dateOfBirth: Date | null;
}

const VISIT_STATUSES = ["PARTIALLY_PAID", "PAID", "REFUNDED"] as const;

// Visits = bills (sales that are not draft or void) per customer.
export const findVisitStats = async (adminId: string, branchId?: string | null) => {
  const rows = await prisma.sale.groupBy({
    by: ["customerId"],
    where: {
      customerId: { not: null },
      status: { in: [...VISIT_STATUSES] },
      branch: { adminId, ...(branchId && { id: branchId }) },
    },
    _count: { _all: true },
    _max: { createdAt: true },
  });

  return new Map(rows.map((row) => [row.customerId as string, { visits: row._count._all, lastVisitAt: row._max.createdAt }]));
};

export const findOptedInCustomers = (adminId: string, extra: Prisma.CustomerWhereInput = {}) =>
  prisma.customer.findMany({
    where: { adminId, deletedAt: null, whatsappOptIn: true, ...extra },
    select: { id: true, name: true, phone: true, dateOfBirth: true },
  });

export const countCustomers = (where: Prisma.CustomerWhereInput) => prisma.customer.count({ where });

export const findCustomerOfTenant = (customerId: string, adminId: string) =>
  prisma.customer.findFirst({ where: { id: customerId, adminId, deletedAt: null } });

export const setCustomerConsent = (customerId: string, optIn: boolean) =>
  prisma.customer.update({
    where: { id: customerId },
    data: optIn
      ? { whatsappOptIn: true, whatsappOptInAt: new Date(), whatsappOptOutAt: null }
      : { whatsappOptIn: false, whatsappOptOutAt: new Date() },
    select: { id: true, name: true, phone: true, whatsappOptIn: true, whatsappOptInAt: true, whatsappOptOutAt: true },
  });

// ---- Opt-outs ----

export const recordOptOut = (input: {
  adminId: string;
  customerId: string | null;
  phone: string;
  source: "STOP_REPLY" | "TENANT";
  campaignId?: string | null;
}) =>
  prisma.$transaction(async (tx) => {
    if (input.customerId) {
      await tx.customer.update({
        where: { id: input.customerId },
        data: { whatsappOptIn: false, whatsappOptOutAt: new Date() },
      });
    }
    return tx.marketingOptOut.create({ data: { ...input, campaignId: input.campaignId ?? null } });
  });

export const findCustomersByPhoneSuffix = (digits: string, adminId?: string) =>
  prisma.customer.findMany({
    where: { deletedAt: null, phone: { endsWith: digits }, ...(adminId && { adminId }) },
    select: { id: true, adminId: true, phone: true, whatsappOptIn: true },
  });

export const findMessageLogByProviderId = (providerMessageId: string) =>
  prisma.messageLog.findUnique({
    where: { providerMessageId },
    select: { id: true, adminId: true, customerId: true, campaignId: true, recipient: true },
  });

export const countOptOutsByTenant = async (where: Prisma.MarketingOptOutWhereInput) => {
  const rows = await prisma.marketingOptOut.groupBy({ by: ["adminId"], where, _count: { _all: true } });
  return new Map(rows.map((row) => [row.adminId, row._count._all]));
};

// ---- Message logs for campaigns ----

export const findCampaignLoggedCustomerIds = async (campaignId: string) => {
  const rows = await prisma.messageLog.findMany({ where: { campaignId }, select: { customerId: true } });
  return new Set(rows.map((row) => row.customerId).filter((id): id is string => Boolean(id)));
};

export const createCampaignMessageLog = (data: Prisma.MessageLogUncheckedCreateInput) =>
  prisma.messageLog.create({ data: { purpose: CAMPAIGN_PURPOSE, category: "MARKETING", ...data } });

export const countCampaignMessagesSince = (adminId: string, since: Date) =>
  prisma.messageLog.count({
    where: { adminId, purpose: CAMPAIGN_PURPOSE, createdAt: { gte: since }, status: { not: "FAILED" } },
  });

export const findCampaignOfMessage = (logId: string) =>
  prisma.messageLog.findUnique({
    where: { id: logId },
    select: { campaignId: true, campaign: { select: { id: true, adminId: true, pricePerMessage: true } } },
  });

// ---- Health and cost aggregates ----

export const groupMessagesByTenantAndStatus = (where: Prisma.MessageLogWhereInput) =>
  prisma.messageLog.groupBy({
    by: ["adminId", "status"],
    where,
    _count: { _all: true },
  });

export const groupMessageCostByTenant = (where: Prisma.MessageLogWhereInput) =>
  prisma.messageLog.groupBy({
    by: ["adminId"],
    where,
    _count: { _all: true },
    _sum: { cost: true },
  });

export const groupMessagesByStatusWhere = (where: Prisma.MessageLogWhereInput) =>
  prisma.messageLog.groupBy({ by: ["status"], where, _count: { _all: true } });

export const groupFailedByCode = (where: Prisma.MessageLogWhereInput) =>
  prisma.messageLog.groupBy({
    by: ["errorCode"],
    where: { ...where, status: "FAILED" },
    _count: { _all: true },
  });

export const sumCampaignBilled = async (where: Prisma.MarketingCampaignWhereInput) => {
  const rows = await prisma.marketingCampaign.groupBy({
    by: ["adminId"],
    where: { ...where, paymentStatus: "PAID" },
    _sum: { taxableAmount: true },
  });
  return new Map(rows.map((row) => [row.adminId, row._sum.taxableAmount ?? new Prisma.Decimal(0)]));
};
