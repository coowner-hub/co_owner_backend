import { Prisma } from "../../generated/prisma/client.js";
import { FAILURE_REASONS, failureReasonFor, type FailureReason } from "../constants/campaigns.js";
import {
  countCampaigns,
  findTenantForCampaigns,
  findTenantMessagingSettings,
  findTenantMessagingSettingsFor,
  findTenantsBasic,
  groupFailedByCode,
  groupMessageCostByTenant,
  groupMessagesByStatusWhere,
  sumCampaignBilled,
  upsertTenantMessagingSettings,
} from "../repositories/campaign.repository.js";
import { getMessagingSettings } from "../repositories/messaging.repository.js";
import type {
  CampaignReviewQuery,
  CostsQuery,
  HealthOverviewQuery,
  MessageOwnerBody,
  TenantHealthDetailQuery,
  TenantHealthQuery,
  UpdateTenantMessagingBody,
} from "../schemas/campaign.schema.js";
import { round2 } from "../utils/billing-tax.js";
import { toCsv } from "../utils/csv.js";
import HttpStatus from "../constants/http-status.js";
import ApiError from "../utils/errors/api-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { getPagination, getPaginationMeta } from "../utils/pagination.js";
import {
  dailyLimitFor,
  emptyStats,
  listCampaignsForReview,
  resolveWindow,
  tenantMessageStats,
  type TenantMessageStats,
} from "./campaign.service.js";
import { sendNoticeEmail } from "./email.service.js";

const ZERO = new Prisma.Decimal(0);
const QUALITY_ORDER = { LOW: 0, MEDIUM: 1, GREEN: 2 } as const;
const EXPORT_LIMIT = 5000;

const percent = (part: number, whole: number) => (whole ? Number(((part / whole) * 100).toFixed(1)) : null);
const change = (now: number, before: number) => ({
  previous: before,
  change: now - before,
  changePercent: before ? Number((((now - before) / before) * 100).toFixed(1)) : null,
});

const industryWhere = (industry?: string): Prisma.MessageLogWhereInput =>
  industry ? { admin: { adminProfile: { is: { industry: { code: industry } } } } } : {};

const tenantWhere = (query: { search?: string; industry?: string }): Prisma.UserWhereInput => {
  const and: Prisma.UserWhereInput[] = [];
  if (query.search) {
    const contains = { contains: query.search, mode: "insensitive" as const };
    and.push({ OR: [{ name: contains }, { email: contains }, { adminProfile: { is: { businessName: contains } } }] });
  }
  if (query.industry) and.push({ adminProfile: { is: { industry: { code: query.industry } } } });
  return and.length ? { AND: and } : {};
};

const tenantSummary = (tenant: Awaited<ReturnType<typeof findTenantsBasic>>[number]) => ({
  id: tenant.id,
  name: tenant.name,
  businessName: tenant.adminProfile?.businessName ?? tenant.name,
  industry: tenant.adminProfile?.industry ?? null,
});

const failureBreakdown = async (where: Prisma.MessageLogWhereInput) => {
  const rows = await groupFailedByCode(where);
  const counts = new Map<FailureReason, number>();
  for (const row of rows) {
    const reason = failureReasonFor(row.errorCode);
    counts.set(reason, (counts.get(reason) ?? 0) + row._count._all);
  }
  return [...counts.entries()]
    .map(([reason, count]) => ({ reason, label: FAILURE_REASONS[reason], count }))
    .sort((a, b) => b.count - a.count);
};

// ---- Header cards ----

export const getHealthOverview = async (query: HealthOverviewQuery) => {
  const window = resolveWindow(query);
  const scope = industryWhere(query.industry);
  const [settings, current, previous, reasons, pending] = await Promise.all([
    getMessagingSettings(),
    groupMessagesByStatusWhere({ ...scope, createdAt: { gte: window.from, lt: window.to } }),
    groupMessagesByStatusWhere({ ...scope, createdAt: { gte: window.previousFrom, lt: window.previousTo } }),
    failureBreakdown({ ...scope, createdAt: { gte: window.from, lt: window.to } }),
    listCampaignsForReview({
      status: "PENDING_REVIEW",
      industry: query.industry,
      submitted: "all",
      sort: "oldest",
      limit: 1,
    } as CampaignReviewQuery),
  ]);

  const count = (rows: typeof current, ...statuses: string[]) =>
    rows.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row._count._all, 0);
  const sent = count(current, "QUEUED", "SENT", "DELIVERED", "READ", "FAILED");
  const sentBefore = count(previous, "QUEUED", "SENT", "DELIVERED", "READ", "FAILED");
  const delivered = count(current, "DELIVERED", "READ");
  const failed = count(current, "FAILED");

  return {
    window: { from: window.from, to: window.to },
    sent: { value: sent, ...change(sent, sentBefore) },
    delivered: { count: delivered, rate: percent(delivered, sent), target: Number(settings.deliveryTarget) },
    failed: { count: failed, rate: percent(failed, sent), reasons: reasons.length, byReason: reasons },
    waitingForApproval: { count: pending.meta.needsReview, passedAllChecks: pending.meta.passedAllChecks },
  };
};

// ---- Tenant health ----

const loadTenantHealth = async (query: TenantHealthQuery) => {
  const window = resolveWindow(query);
  const [settings, stats, tenants] = await Promise.all([
    getMessagingSettings(),
    tenantMessageStats(window, industryWhere(query.industry)),
    findTenantsBasic(tenantWhere(query)),
  ]);
  const own = new Map((await findTenantMessagingSettingsFor(tenants.map((tenant) => tenant.id))).map((row) => [row.adminId, row]));

  // Tenants with messages in the window, plus any whose marketing is paused.
  const rows = tenants
    .filter((tenant) => stats.has(tenant.id) || own.get(tenant.id)?.marketingStatus === "PAUSED")
    .map((tenant) => {
      const entry: TenantMessageStats = stats.get(tenant.id) ?? emptyStats();
      const controls = own.get(tenant.id);
      return {
        tenant: tenantSummary(tenant),
        quality: entry.quality,
        sent: entry.sent,
        delivered: entry.delivered,
        deliveryRate: entry.deliveryRate,
        failed: entry.failed,
        failureRate: entry.failureRate,
        optOuts: entry.optOuts,
        optOutRate: entry.optOutRate,
        marketing: controls?.marketingStatus ?? "ACTIVE",
        dailyLimit: dailyLimitFor(controls?.dailyLimit, settings),
        approvalMode: controls?.approvalMode ?? "EVERY_CAMPAIGN",
      };
    })
    .filter((row) => (!query.quality || row.quality === query.quality) && (!query.marketing || row.marketing === query.marketing));

  rows.sort((a, b) => {
    if (query.sort === "most_failed") return b.failed - a.failed;
    if (query.sort === "worst_quality") return QUALITY_ORDER[a.quality] - QUALITY_ORDER[b.quality] || b.sent - a.sent;
    if (query.sort === "name") return a.tenant.businessName.localeCompare(b.tenant.businessName);
    return b.sent - a.sent;
  });

  return { window, rows };
};

export const listTenantHealth = async (query: TenantHealthQuery) => {
  const { window, rows } = await loadTenantHealth(query);
  const { page, limit, skip } = getPagination(query);
  return {
    items: rows.slice(skip, skip + limit),
    meta: {
      ...getPaginationMeta(rows.length, page, limit),
      window: { from: window.from, to: window.to },
      byQuality: {
        GREEN: rows.filter((row) => row.quality === "GREEN").length,
        MEDIUM: rows.filter((row) => row.quality === "MEDIUM").length,
        LOW: rows.filter((row) => row.quality === "LOW").length,
      },
      paused: rows.filter((row) => row.marketing === "PAUSED").length,
    },
  };
};

export const exportTenantHealthCsv = async (query: TenantHealthQuery) => {
  const { rows } = await loadTenantHealth(query);
  return toCsv(
    ["Business", "Industry", "Quality", "Sent", "Delivered %", "Failed", "Opt-outs %", "Marketing", "Daily limit", "Approval"],
    rows.slice(0, EXPORT_LIMIT).map((row) => [
      row.tenant.businessName,
      row.tenant.industry?.name ?? "",
      row.quality,
      row.sent,
      row.deliveryRate,
      row.failed,
      row.optOutRate,
      row.marketing,
      row.dailyLimit,
      row.approvalMode,
    ])
  );
};

const getTenantOrThrow = async (adminId: string) => {
  const tenant = await findTenantForCampaigns(adminId);
  if (!tenant) throw new NotFoundError("Tenant not found");
  return tenant;
};

// Side panel: controls, numbers and why messages failed.
export const getTenantHealth = async (adminId: string, query: TenantHealthDetailQuery) => {
  const tenant = await getTenantOrThrow(adminId);
  const window = resolveWindow(query);
  const [settings, own, stats, reasons, pendingReview, scheduled] = await Promise.all([
    getMessagingSettings(),
    findTenantMessagingSettings(adminId),
    tenantMessageStats(window, { adminId: { in: [adminId] } }),
    failureBreakdown({ adminId, createdAt: { gte: window.from, lt: window.to } }),
    countCampaigns({ adminId, status: "PENDING_REVIEW" }),
    countCampaigns({ adminId, status: { in: ["AWAITING_PAYMENT", "SCHEDULED", "SENDING"] } }),
  ]);
  const entry = stats.get(adminId) ?? emptyStats();

  return {
    tenant: {
      id: tenant.id,
      name: tenant.name,
      email: tenant.email,
      businessName: tenant.adminProfile?.businessName ?? tenant.name,
      industry: tenant.adminProfile?.industry ?? null,
    },
    window: { from: window.from, to: window.to },
    marketing: {
      status: own?.marketingStatus ?? "ACTIVE",
      pausedReason: own?.pausedReason ?? null,
      pausedAt: own?.pausedAt ?? null,
      pausedBy: own?.pausedBy ?? null,
      dailyLimit: dailyLimitFor(own?.dailyLimit, settings),
      customDailyLimit: own?.dailyLimit ?? null,
      defaultDailyLimit: settings.defaultDailyLimit,
      approvalMode: own?.approvalMode ?? "EVERY_CAMPAIGN",
      creditBalance: round2(own?.creditBalance ?? ZERO).toFixed(2),
    },
    stats: entry,
    failureReasons: reasons,
    campaigns: { pendingReview, upcoming: scheduled },
  };
};

export const updateTenantMessaging = async (adminId: string, actorId: string, body: UpdateTenantMessagingBody) => {
  await getTenantOrThrow(adminId);
  const before = await findTenantMessagingSettings(adminId);

  const data: Parameters<typeof upsertTenantMessagingSettings>[1] = {};
  if (body.marketingStatus === "PAUSED") {
    Object.assign(data, { marketingStatus: "PAUSED", pausedReason: body.reason, pausedAt: new Date(), pausedById: actorId });
  } else if (body.marketingStatus === "ACTIVE") {
    Object.assign(data, { marketingStatus: "ACTIVE", pausedReason: null, pausedAt: null, pausedById: null });
  }
  if (body.dailyLimit !== undefined) data.dailyLimit = body.dailyLimit;
  if (body.approvalMode) data.approvalMode = body.approvalMode;

  await upsertTenantMessagingSettings(adminId, data);

  const changes: Record<string, { from: unknown; to: unknown }> = {};
  const fields = { marketingStatus: "ACTIVE", dailyLimit: null, approvalMode: "EVERY_CAMPAIGN" } as const;
  for (const [key, fallback] of Object.entries(fields) as [keyof typeof fields, unknown][]) {
    if (body[key] === undefined) continue;
    const from = before?.[key] ?? fallback;
    if (from !== body[key]) changes[key] = { from, to: body[key] };
  }

  return { health: await getTenantHealth(adminId, { range: "today" }), changes };
};

export const messageTenantOwner = async (adminId: string, body: MessageOwnerBody) => {
  const tenant = await getTenantOrThrow(adminId);
  try {
    await sendNoticeEmail({
      to: tenant.email,
      subject: body.subject,
      greetingName: tenant.name,
      paragraphs: body.message.split(/\n{2,}/),
    });
  } catch {
    throw new ApiError({ statusCode: HttpStatus.BAD_GATEWAY, message: "The e-mail could not be sent. Try again later" });
  }
  return { to: tenant.email, subject: body.subject, channel: "EMAIL" as const };
};

// ---- Costs ----

const loadCosts = async (query: CostsQuery) => {
  const window = resolveWindow(query);
  const scope = industryWhere(query.industry);
  const range = { gte: window.from, lt: window.to };
  const [rows, previous, tenants, billed] = await Promise.all([
    groupMessageCostByTenant({ ...scope, adminId: { not: null }, createdAt: range }),
    groupMessageCostByTenant({ ...scope, createdAt: { gte: window.previousFrom, lt: window.previousTo } }),
    findTenantsBasic(tenantWhere(query)),
    sumCampaignBilled({ paidAt: range }),
  ]);
  const byId = new Map(tenants.map((tenant) => [tenant.id, tenant]));

  const totalMessages = rows.reduce((sum, row) => sum + row._count._all, 0);
  const totalCost = rows.reduce((sum, row) => sum.add(row._sum.cost ?? ZERO), ZERO);
  const previousMessages = previous.reduce((sum, row) => sum + row._count._all, 0);

  const items = rows
    .filter((row) => byId.has(row.adminId as string))
    .map((row) => {
      const cost = row._sum.cost ?? ZERO;
      return {
        tenant: tenantSummary(byId.get(row.adminId as string)!),
        messages: row._count._all,
        cost: round2(cost).toFixed(2),
        costValue: cost.toNumber(),
        share: totalCost.greaterThan(0) ? Number(cost.div(totalCost).mul(100).toFixed(1)) : null,
        billedToTenant: round2(billed.get(row.adminId as string) ?? ZERO).toFixed(2),
      };
    });

  items.sort((a, b) =>
    query.sort === "most_messages"
      ? b.messages - a.messages
      : query.sort === "name"
        ? a.tenant.businessName.localeCompare(b.tenant.businessName)
        : b.costValue - a.costValue
  );

  const systemMessages = await groupMessageCostByTenant({ ...scope, adminId: null, createdAt: range });
  const platform = systemMessages[0];

  return {
    window,
    items: items.map(({ costValue: _costValue, ...rest }) => rest),
    totals: {
      cost: round2(totalCost).toFixed(2),
      messages: { value: totalMessages, ...change(totalMessages, previousMessages) },
      costPerMessage: totalMessages ? round2(totalCost.div(totalMessages)).toFixed(2) : null,
      billedToTenants: round2([...billed.values()].reduce((sum, value) => sum.add(value), ZERO)).toFixed(2),
      notLinkedToTenant: { messages: platform?._count._all ?? 0, cost: round2(platform?._sum.cost ?? ZERO).toFixed(2) },
    },
  };
};

export const getCosts = async (query: CostsQuery) => {
  const { window, items, totals } = await loadCosts(query);
  const { page, limit, skip } = getPagination(query);
  return {
    items: items.slice(skip, skip + limit),
    meta: { ...getPaginationMeta(items.length, page, limit), window: { from: window.from, to: window.to }, totals },
  };
};

export const exportCostsCsv = async (query: CostsQuery) => {
  const { items, totals } = await loadCosts(query);
  return toCsv(
    ["Business", "Industry", "Messages", "Cost (INR)", "Share %", "Billed to tenant (INR)"],
    [
      ...items.slice(0, EXPORT_LIMIT).map((row) => [row.tenant.businessName, row.tenant.industry?.name ?? "", row.messages, row.cost, row.share, row.billedToTenant]),
      ["Total", "", totals.messages.value, totals.cost, 100, totals.billedToTenants],
    ]
  );
};

// ---- Review queue export ----

export const exportCampaignsCsv = async (query: CampaignReviewQuery) => {
  const result = await listCampaignsForReview({ ...query, page: 1, limit: 100 });
  // listCampaignsForReview pages by 100; walk the pages for the export.
  const rows = [...result.items];
  for (let page = 2; page <= result.meta.totalPages && rows.length < EXPORT_LIMIT; page++) {
    rows.push(...(await listCampaignsForReview({ ...query, page, limit: 100 })).items);
  }

  return toCsv(
    ["Campaign", "Business", "Industry", "Status", "Quality", "Audience", "Messages", "Submitted", "Send at", "Checks"],
    rows.map((row) => [
      row.name,
      row.tenant.businessName,
      row.tenant.industry?.name ?? "",
      row.status,
      row.quality,
      row.audience,
      row.messages,
      row.submittedAt,
      row.sendAt,
      row.checks.label,
    ])
  );
};

