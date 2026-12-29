import logger from "../config/logger.js";
import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { MarketingCampaign, MessagingSettings } from "../../generated/prisma/client.js";
import {
  AUDIENCE_LABELS,
  CAMPAIGN_MIN_LEAD_MINUTES,
  CAMPAIGN_PAYMENT_LINK_DAYS,
  CAMPAIGN_REJECT_REASONS,
  CHECK_LABELS,
  DEFAULT_CAMPAIGN_FOOTER,
  OPT_OUT_PATTERN,
  QUALITY_THRESHOLDS,
  STOP_WORDS,
  type CampaignCheck,
  type TenantQuality,
} from "../constants/campaigns.js";
import {
  assertRazorpayConfigured,
  cancelPaymentLink,
  createPaymentLink,
  razorpayConfigured,
  razorpayContact,
  toPaise,
} from "../integrations/razorpay.js";
import {
  WhatsAppApiError,
  submitTemplate,
  toWhatsAppNumber,
  whatsappTemplatesConfigured,
} from "../integrations/whatsapp.js";
import { getBillingSettings } from "../repositories/billing-settings.repository.js";
import {
  addTenantCredit,
  countCampaigns,
  countCustomers,
  countReviewedCampaigns,
  createCampaign,
  findBranchOfTenant,
  findCampaignById,
  findCampaignByLinkId,
  findCampaignOfMessage,
  findCampaignPage,
  findCampaigns,
  findCustomerOfTenant,
  findCustomersByPhoneSuffix,
  findMessageLogByProviderId,
  findOptedInCustomers,
  findTenantForCampaigns,
  findTenantMessagingSettings,
  findTenantMessagingSettingsFor,
  findVisitStats,
  groupMessagesByTenantAndStatus,
  countOptOutsByTenant,
  recordOptOut,
  setCustomerConsent,
  transitionCampaign,
  updateCampaign,
  type AudienceCustomer,
  type AudienceSpec,
  type CampaignRecord,
} from "../repositories/campaign.repository.js";
import { getMessagingSettings } from "../repositories/messaging.repository.js";
import type {
  ApprovePassedBody,
  CampaignReviewQuery,
  CreateCampaignBody,
  CustomerConsentBody,
  EstimateCampaignBody,
  MarkCampaignPaidBody,
  PayCampaignBody,
  RejectCampaignBody,
  TenantCampaignListQuery,
  UpdateCampaignBody,
} from "../schemas/campaign.schema.js";
import { runInBackground } from "../utils/background-task.js";
import { computeTax, formatIstDate, round2 } from "../utils/billing-tax.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { getPagination, getPaginationMeta } from "../utils/pagination.js";
import { sendNoticeEmail } from "./email.service.js";

const ZERO = new Prisma.Decimal(0);
const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const QUALITY_WINDOW_DAYS = 30;
const REVIEW_SCAN_LIMIT = 500;

// ---- Time ----

export const istDayStart = (date: Date) =>
  new Date(Math.floor((date.getTime() + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS);

export interface DateWindow {
  from: Date;
  to: Date;
  previousFrom: Date;
  previousTo: Date;
}

// today | yesterday | 7d | 30d (India days), or an explicit from / to (whole days).
export const resolveWindow = (query: { range?: string; from?: Date; to?: Date }, now = new Date()): DateWindow => {
  const today = istDayStart(now);
  let from: Date;
  let to: Date;

  if (query.from || query.to) {
    from = query.from ? istDayStart(query.from) : new Date(0);
    to = query.to ? new Date(istDayStart(query.to).getTime() + DAY_MS) : now;
  } else if (query.range === "yesterday") {
    from = new Date(today.getTime() - DAY_MS);
    to = today;
  } else if (query.range === "7d") {
    from = new Date(today.getTime() - 6 * DAY_MS);
    to = now;
  } else if (query.range === "30d") {
    from = new Date(today.getTime() - 29 * DAY_MS);
    to = now;
  } else {
    from = today;
    to = now;
  }

  const length = Math.max(to.getTime() - from.getTime(), 1);
  return { from, to, previousFrom: new Date(from.getTime() - length), previousTo: from };
};

const percent = (part: number, whole: number) => (whole ? Number(((part / whole) * 100).toFixed(1)) : null);

// ---- Quality ----

export const qualityFor = (failureRate: number | null, optOutRate: number | null): TenantQuality => {
  const failed = failureRate ?? 0;
  const optOuts = optOutRate ?? 0;
  if (failed >= QUALITY_THRESHOLDS.lowFailurePercent || optOuts >= QUALITY_THRESHOLDS.lowOptOutPercent) return "LOW";
  if (failed >= QUALITY_THRESHOLDS.mediumFailurePercent || optOuts >= QUALITY_THRESHOLDS.mediumOptOutPercent) {
    return "MEDIUM";
  }
  return "GREEN";
};

export interface TenantMessageStats {
  sent: number; // every message tried in the window
  delivered: number; // delivered or read
  read: number;
  failed: number;
  optOuts: number;
  deliveryRate: number | null;
  failureRate: number | null;
  optOutRate: number | null;
  quality: TenantQuality;
}

export const emptyStats = (): TenantMessageStats => ({
  sent: 0,
  delivered: 0,
  read: 0,
  failed: 0,
  optOuts: 0,
  deliveryRate: null,
  failureRate: null,
  optOutRate: null,
  quality: "GREEN",
});

// Message stats per tenant in a window. Tenants with no messages are absent.
export const tenantMessageStats = async (
  window: { from: Date; to: Date },
  where: Prisma.MessageLogWhereInput = {}
): Promise<Map<string, TenantMessageStats>> => {
  const range = { gte: window.from, lt: window.to };
  const [rows, optOuts] = await Promise.all([
    groupMessagesByTenantAndStatus({ ...where, adminId: { not: null }, createdAt: range }),
    countOptOutsByTenant({ createdAt: range }),
  ]);

  const stats = new Map<string, TenantMessageStats>();
  for (const row of rows) {
    const adminId = row.adminId as string;
    const entry = stats.get(adminId) ?? emptyStats();
    const count = row._count._all;
    entry.sent += count;
    if (row.status === "DELIVERED" || row.status === "READ") entry.delivered += count;
    if (row.status === "READ") entry.read += count;
    if (row.status === "FAILED") entry.failed += count;
    stats.set(adminId, entry);
  }

  for (const [adminId, entry] of stats) {
    entry.optOuts = optOuts.get(adminId) ?? 0;
    entry.deliveryRate = percent(entry.delivered, entry.sent);
    entry.failureRate = percent(entry.failed, entry.sent);
    entry.optOutRate = percent(entry.optOuts, entry.sent);
    entry.quality = qualityFor(entry.failureRate, entry.optOutRate);
  }

  return stats;
};

const qualityWindow = (now = new Date()) => ({ from: new Date(now.getTime() - QUALITY_WINDOW_DAYS * DAY_MS), to: now });

export const tenantQualities = async (adminIds: string[], now = new Date()) => {
  if (adminIds.length === 0) return new Map<string, TenantMessageStats>();
  return tenantMessageStats(qualityWindow(now), { adminId: { in: adminIds } });
};

// ---- Audience ----

export const audienceLabel = (spec: Pick<AudienceSpec, "audience" | "audienceDays" | "audienceMinVisits">) =>
  AUDIENCE_LABELS[spec.audience]
    .replace("{days}", String(spec.audienceDays ?? ""))
    .replace("{visits}", String(spec.audienceMinVisits ?? ""));

const birthdayWithinDays = (dateOfBirth: Date, now: Date, days: number) => {
  const today = new Date(istDayStart(now).getTime() + IST_OFFSET_MS); // India calendar date at 00:00 UTC
  for (let i = 0; i < days; i++) {
    const day = new Date(today.getTime() + i * DAY_MS);
    if (day.getUTCMonth() === dateOfBirth.getUTCMonth() && day.getUTCDate() === dateOfBirth.getUTCDate()) return true;
  }
  return false;
};

// Opted-in customers the campaign goes to, with a usable WhatsApp number.
export const resolveAudience = async (
  spec: AudienceSpec,
  countryCode: string,
  now = new Date()
): Promise<AudienceCustomer[]> => {
  const needsVisits = spec.audience === "INACTIVE" || spec.audience === "FREQUENT" || Boolean(spec.branchId);
  const [customers, visits] = await Promise.all([
    findOptedInCustomers(
      spec.adminId,
      spec.audience === "NEW_CUSTOMERS" ? { createdAt: { gte: new Date(now.getTime() - (spec.audienceDays ?? 30) * DAY_MS) } } : {}
    ),
    needsVisits ? findVisitStats(spec.adminId, spec.branchId) : Promise.resolve(new Map()),
  ]);

  return customers.filter((customer) => {
    if (!toWhatsAppNumber(customer.phone, countryCode)) return false;
    const visit = visits.get(customer.id) as { visits: number; lastVisitAt: Date | null } | undefined;
    if (spec.branchId && !visit) return false; // branch campaigns go to that branch's customers

    switch (spec.audience) {
      case "INACTIVE":
        return Boolean(visit?.lastVisitAt && visit.lastVisitAt < new Date(now.getTime() - (spec.audienceDays ?? 30) * DAY_MS));
      case "FREQUENT":
        return (visit?.visits ?? 0) >= (spec.audienceMinVisits ?? 1);
      case "BIRTHDAYS_THIS_WEEK":
        return Boolean(customer.dateOfBirth && birthdayWithinDays(customer.dateOfBirth, now, 7));
      default:
        return true;
    }
  });
};

const firstName = (name: string) => name.trim().split(/\s+/)[0] || "there";

// The tenant writes {name}; the WhatsApp template uses {{1}}.
export const toTemplateBody = (messageText: string) => messageText.replace(/\{\s*name\s*\}/gi, "{{1}}");
const usesName = (messageText: string) => /\{\s*name\s*\}/i.test(messageText);

export const renderPreview = (campaign: { messageText: string; footerText: string | null }, businessName: string, sampleName = "Priya") => ({
  header: businessName,
  body: campaign.messageText.replace(/\{\s*name\s*\}/gi, sampleName),
  footer: campaign.footerText,
});

// ---- Limits and checks ----

export const dailyLimitFor = (tenantLimit: number | null | undefined, settings: MessagingSettings) =>
  tenantLimit ?? settings.defaultDailyLimit;

interface CheckContext {
  marketingPaused: boolean;
  dailyLimit: number;
  quality: TenantQuality;
}

export const computeChecks = (
  campaign: Pick<MarketingCampaign, "recipientCount" | "messageText" | "footerText"> & {
    template: { status: string; rejectionReason: string | null } | null;
  },
  context: CheckContext
): CampaignCheck[] => {
  const optOutText = `${campaign.messageText}\n${campaign.footerText ?? ""}`;
  const template = campaign.template;
  const templateDetail = !template
    ? "Not submitted to WhatsApp"
    : template.status === "APPROVED"
      ? null
      : template.status === "REJECTED"
        ? `Rejected by WhatsApp${template.rejectionReason ? `: ${template.rejectionReason}` : ""}`
        : template.status === "PENDING"
          ? "Waiting for WhatsApp review"
          : template.rejectionReason ?? `Template is ${template.status}`;

  return [
    {
      key: "OPTED_IN",
      label: CHECK_LABELS.OPTED_IN,
      passed: campaign.recipientCount > 0,
      detail: campaign.recipientCount > 0 ? `${campaign.recipientCount} opted-in customers` : "No opted-in customers match",
    },
    {
      key: "OPT_OUT_LINE",
      label: CHECK_LABELS.OPT_OUT_LINE,
      passed: OPT_OUT_PATTERN.test(optOutText),
      detail: OPT_OUT_PATTERN.test(optOutText) ? null : 'Add a line such as "Reply STOP to opt out"',
    },
    { key: "TEMPLATE_APPROVED", label: CHECK_LABELS.TEMPLATE_APPROVED, passed: template?.status === "APPROVED", detail: templateDetail },
    {
      key: "DAILY_LIMIT",
      label: CHECK_LABELS.DAILY_LIMIT,
      passed: campaign.recipientCount <= context.dailyLimit,
      detail: `${campaign.recipientCount} of ${context.dailyLimit} a day`,
    },
    {
      key: "TENANT_QUALITY",
      label: CHECK_LABELS.TENANT_QUALITY,
      passed: context.quality !== "LOW",
      detail: context.quality,
    },
    {
      key: "MARKETING_ACTIVE",
      label: CHECK_LABELS.MARKETING_ACTIVE,
      passed: !context.marketingPaused,
      detail: context.marketingPaused ? "Marketing is paused for this tenant" : null,
    },
  ];
};

const summarizeChecks = (checks: CampaignCheck[]) => {
  const issues = checks.filter((check) => !check.passed).length;
  return { allPassed: issues === 0, issues, label: issues === 0 ? "All passed" : `${issues} issue${issues > 1 ? "s" : ""}` };
};

// Live checks for many campaigns at once (template state, quality and pauses change).
export const checksFor = async (campaigns: CampaignRecord[], now = new Date()) => {
  const adminIds = [...new Set(campaigns.map((campaign) => campaign.adminId))];
  const [settings, tenantSettings, qualities] = await Promise.all([
    getMessagingSettings(),
    findTenantMessagingSettingsFor(adminIds),
    tenantQualities(adminIds, now),
  ]);
  const settingsByTenant = new Map(tenantSettings.map((row) => [row.adminId, row]));

  return new Map(
    campaigns.map((campaign) => {
      const own = settingsByTenant.get(campaign.adminId);
      const quality = qualities.get(campaign.adminId)?.quality ?? "GREEN";
      const checks = computeChecks(campaign, {
        marketingPaused: own?.marketingStatus === "PAUSED",
        dailyLimit: dailyLimitFor(own?.dailyLimit, settings),
        quality,
      });
      return [campaign.id, { checks, quality, ...summarizeChecks(checks) }];
    })
  );
};

// ---- Formatting ----

const money = (value: Prisma.Decimal | null | undefined) => (value == null ? null : round2(value).toFixed(2));

export const formatCampaign = (campaign: CampaignRecord) => ({
  id: campaign.id,
  name: campaign.name,
  status: campaign.status,
  tenant: {
    id: campaign.admin.id,
    name: campaign.admin.name,
    businessName: campaign.admin.adminProfile?.businessName ?? null,
    industry: campaign.admin.adminProfile?.industry ?? null,
  },
  branch: campaign.branch,
  audience: {
    type: campaign.audience,
    days: campaign.audienceDays,
    minVisits: campaign.audienceMinVisits,
    label: audienceLabel(campaign),
  },
  messageText: campaign.messageText,
  footerText: campaign.footerText,
  offer: campaign.offer,
  preview: renderPreview(campaign, campaign.admin.adminProfile?.businessName ?? campaign.admin.name),
  sendAt: campaign.sendAt,
  recipientCount: campaign.recipientCount,
  template: campaign.template,
  price: {
    pricePerMessage: money(campaign.pricePerMessage),
    grossAmount: money(campaign.grossAmount),
    creditApplied: money(campaign.creditApplied),
    taxableAmount: money(campaign.taxableAmount),
    taxAmount: money(campaign.taxAmount),
    totalAmount: money(campaign.totalAmount),
  },
  payment: {
    status: campaign.paymentStatus,
    method: campaign.paymentMethod,
    reference: campaign.paymentReference,
    linkUrl: campaign.gatewayLinkUrl,
    paidAt: campaign.paidAt,
    markedPaidBy: campaign.markedPaidBy,
  },
  review: {
    submittedAt: campaign.submittedAt,
    reviewedAt: campaign.reviewedAt,
    reviewedBy: campaign.reviewedBy,
    autoApproved: campaign.autoApproved,
    rejectionReason: campaign.rejectionReason,
    rejectionLabel: campaign.rejectionReason
      ? (CAMPAIGN_REJECT_REASONS as Record<string, string>)[campaign.rejectionReason] ?? campaign.rejectionReason
      : null,
    note: campaign.reviewNote,
  },
  delivery: {
    sendingStartedAt: campaign.sendingStartedAt,
    sentAt: campaign.sentAt,
    sentCount: campaign.sentCount,
    skippedCount: campaign.skippedCount,
    creditIssued: money(campaign.creditIssued),
    holdReason: campaign.holdReason,
  },
  cancelledAt: campaign.cancelledAt,
  cancelReason: campaign.cancelReason,
  createdBy: campaign.createdBy,
  createdAt: campaign.createdAt,
  updatedAt: campaign.updatedAt,
});

// ---- Pricing ----

const tenantTax = async (amount: Prisma.Decimal, adminId: string, branchState: string | null) => {
  const [billing, tenant] = await Promise.all([getBillingSettings(), findTenantForCampaigns(adminId)]);
  return computeTax(amount, billing, branchState ?? tenant?.adminProfile?.state ?? null);
};

export const estimateCost = async (adminId: string, recipients: number, branchState: string | null) => {
  const [settings, own] = await Promise.all([getMessagingSettings(), findTenantMessagingSettings(adminId)]);
  const price = new Prisma.Decimal(settings.campaignPricePerMessage);
  const gross = round2(price.mul(recipients));
  const credit = Prisma.Decimal.min(own?.creditBalance ?? ZERO, gross);
  const tax = await tenantTax(gross.sub(credit), adminId, branchState);

  return {
    recipients,
    pricePerMessage: money(price),
    grossAmount: money(gross),
    creditAvailable: money(own?.creditBalance ?? ZERO),
    creditApplied: money(credit),
    taxableAmount: money(tax.taxable),
    taxAmount: money(tax.tax),
    totalAmount: money(tax.total),
  };
};

// ---- Notifications ----

const notifyOwner = (adminId: string, subject: string, paragraphs: string[]) =>
  runInBackground(`campaign-notice:${adminId}`, async () => {
    const tenant = await findTenantForCampaigns(adminId);
    if (!tenant?.email) return;
    await sendNoticeEmail({ to: tenant.email, subject, greetingName: tenant.name, paragraphs });
  });

// ---- Tenant app ----

const getTenantOrThrow = async (adminId: string) => {
  const tenant = await findTenantForCampaigns(adminId);
  if (!tenant) throw new NotFoundError("Business not found");
  return tenant;
};

const getOwnCampaignOrThrow = async (adminId: string, campaignId: string) => {
  const campaign = await findCampaignById(campaignId);
  if (!campaign || campaign.adminId !== adminId) throw new NotFoundError("Campaign not found");
  return campaign;
};

const assertBranch = async (adminId: string, branchId: string | null | undefined) => {
  if (!branchId) return null;
  const branch = await findBranchOfTenant(branchId, adminId);
  if (!branch) throw new BadRequestError("Branch not found in your business");
  return branch;
};

const assertSendAt = (sendAt: Date, now = new Date()) => {
  if (sendAt.getTime() < now.getTime() + CAMPAIGN_MIN_LEAD_MINUTES * 60 * 1000) {
    throw new BadRequestError(`Pick a send time at least ${CAMPAIGN_MIN_LEAD_MINUTES} minutes from now`);
  }
};

export const getTenantMarketing = async (adminId: string) => {
  await getTenantOrThrow(adminId);
  const [settings, own, optedIn, totalCustomers] = await Promise.all([
    getMessagingSettings(),
    findTenantMessagingSettings(adminId),
    countCustomers({ adminId, deletedAt: null, whatsappOptIn: true }),
    countCustomers({ adminId, deletedAt: null }),
  ]);

  return {
    marketingStatus: own?.marketingStatus ?? "ACTIVE",
    pausedReason: own?.pausedReason ?? null,
    dailyLimit: dailyLimitFor(own?.dailyLimit, settings),
    approvalMode: own?.approvalMode ?? "EVERY_CAMPAIGN",
    creditBalance: money(own?.creditBalance ?? ZERO),
    pricePerMessage: money(new Prisma.Decimal(settings.campaignPricePerMessage)),
    customers: { total: totalCustomers, optedIn },
    audiences: Object.entries(AUDIENCE_LABELS).map(([type, label]) => ({ type, label })),
  };
};

export const estimateCampaign = async (adminId: string, body: EstimateCampaignBody) => {
  await getTenantOrThrow(adminId);
  const branch = await assertBranch(adminId, body.branchId);
  const settings = await getMessagingSettings();
  const audience = await resolveAudience({ adminId, ...body }, settings.defaultCountryCode);

  return {
    audienceLabel: audienceLabel(body),
    ...(await estimateCost(adminId, audience.length, branch?.state ?? null)),
  };
};

export const createTenantCampaign = async (adminId: string, userId: string, body: CreateCampaignBody) => {
  const tenant = await getTenantOrThrow(adminId);
  if (tenant.status !== "ACTIVE") throw new ConflictError("Your business is not active");
  await assertBranch(adminId, body.branchId);
  if (body.sendAt.getTime() <= Date.now()) throw new BadRequestError("Pick a send time in the future");

  const campaign = await createCampaign({
    adminId,
    branchId: body.branchId ?? null,
    name: body.name,
    messageText: body.messageText,
    footerText: body.footerText === undefined ? DEFAULT_CAMPAIGN_FOOTER : body.footerText,
    offer: body.offer ?? null,
    audience: body.audience,
    audienceDays: body.audienceDays ?? null,
    audienceMinVisits: body.audienceMinVisits ?? null,
    sendAt: body.sendAt,
    createdById: userId,
  });

  return formatCampaign(campaign);
};

export const updateTenantCampaign = async (adminId: string, campaignId: string, body: UpdateCampaignBody) => {
  const campaign = await getOwnCampaignOrThrow(adminId, campaignId);
  if (campaign.status !== "DRAFT" && campaign.status !== "REJECTED") {
    throw new ConflictError("Only a draft or rejected campaign can be edited");
  }
  if (body.branchId !== undefined) await assertBranch(adminId, body.branchId);
  if (body.sendAt && body.sendAt.getTime() <= Date.now()) throw new BadRequestError("Pick a send time in the future");

  const contentChanged =
    (body.messageText !== undefined && body.messageText !== campaign.messageText) ||
    (body.footerText !== undefined && body.footerText !== campaign.footerText);

  const updated = await updateCampaign(campaignId, {
    ...body,
    status: "DRAFT",
    ...(contentChanged && { templateId: null }), // a new template is made on submit
  });

  return formatCampaign(updated);
};

// Creates (or reuses) the campaign's WhatsApp template and sends it to Meta.
const prepareTemplate = async (campaign: CampaignRecord, businessName: string) => {
  if (campaign.template && campaign.template.status !== "REJECTED" && campaign.template.status !== "DISABLED") {
    return campaign.template.id;
  }

  const bodyText = toTemplateBody(campaign.messageText);
  if (/^\s*\{\{1\}\}/.test(bodyText) || /\{\{1\}\}\W*$/.test(bodyText)) {
    throw new BadRequestError("WhatsApp does not allow the message to start or end with {name}. Move it inside a sentence");
  }

  const template = await prisma.messageTemplate.create({
    data: {
      name: `mk_${campaign.id.toLowerCase()}_${Date.now().toString(36)}`.slice(0, 512),
      language: "en",
      category: "MARKETING",
      status: "DRAFT",
      headerText: businessName.slice(0, 60),
      bodyText,
      footerText: campaign.footerText,
      exampleValues: usesName(campaign.messageText) ? ["Priya"] : [],
      createdById: campaign.createdById,
      adminId: campaign.adminId,
    },
  });

  if (!whatsappTemplatesConfigured()) {
    await prisma.messageTemplate.update({
      where: { id: template.id },
      data: { rejectionReason: "WhatsApp is not connected on the server yet" },
    });
    return template.id;
  }

  try {
    const result = await submitTemplate(template);
    await prisma.messageTemplate.update({
      where: { id: template.id },
      data: {
        status: result.status === "APPROVED" ? "APPROVED" : result.status === "REJECTED" ? "REJECTED" : "PENDING",
        providerTemplateId: result.id,
        submittedAt: new Date(),
        rejectionReason: null,
      },
    });
  } catch (error) {
    const message = error instanceof WhatsAppApiError ? error.message : "Could not submit the template";
    logger.warn({ err: error, campaignId: campaign.id }, "Campaign template submission failed");
    await prisma.messageTemplate.update({
      where: { id: template.id },
      data: { rejectionReason: `Could not submit to WhatsApp: ${message}`.slice(0, 500) },
    });
  }

  return template.id;
};

export const submitTenantCampaign = async (adminId: string, campaignId: string) => {
  const campaign = await getOwnCampaignOrThrow(adminId, campaignId);
  if (campaign.status !== "DRAFT" && campaign.status !== "REJECTED") {
    throw new ConflictError("Only a draft or rejected campaign can be submitted");
  }
  const tenant = await getTenantOrThrow(adminId);
  if (tenant.status !== "ACTIVE") throw new ConflictError("Your business is not active");
  assertSendAt(campaign.sendAt);

  const settings = await getMessagingSettings();
  const audience = await resolveAudience(campaign, settings.defaultCountryCode);
  if (audience.length === 0) {
    throw new BadRequestError("No opted-in customers match this audience. Ask customers for WhatsApp consent first");
  }

  const templateId = await prepareTemplate(campaign, tenant.adminProfile?.businessName ?? tenant.name);
  const updated = await updateCampaign(campaignId, {
    status: "PENDING_REVIEW",
    templateId,
    recipientCount: audience.length,
    submittedAt: new Date(),
    reviewedAt: null,
    reviewedById: null,
    rejectionReason: null,
    reviewNote: null,
  });

  const live = (await checksFor([updated])).get(updated.id)!;
  await updateCampaign(updated.id, { checks: live.checks as unknown as Prisma.InputJsonValue });

  // Tenants on auto-approval skip the queue when every check passes.
  const own = await findTenantMessagingSettings(adminId);
  if (own?.approvalMode === "AUTO_IF_CHECKS_PASS" && live.allPassed) {
    return approveCampaign(updated.id, null, { auto: true });
  }

  return { ...formatCampaign(updated), checks: live.checks, checksSummary: { allPassed: live.allPassed, issues: live.issues } };
};

export const listTenantCampaigns = async (adminId: string, query: TenantCampaignListQuery) => {
  const { page, limit, skip } = getPagination(query);
  const [rows, total] = await findCampaignPage(
    { adminId, ...(query.status && { status: query.status }) },
    [{ createdAt: "desc" }, { id: "desc" }],
    skip,
    limit
  );
  return { items: rows.map(formatCampaign), meta: getPaginationMeta(total, page, limit) };
};

export const getTenantCampaign = async (adminId: string, campaignId: string) => {
  const campaign = await getOwnCampaignOrThrow(adminId, campaignId);
  const live = (await checksFor([campaign])).get(campaign.id)!;
  return { ...formatCampaign(campaign), checks: live.checks };
};

// Payment link for an approved campaign. Reuses the open link.
export const payTenantCampaign = async (adminId: string, campaignId: string, body: PayCampaignBody) => {
  const campaign = await getOwnCampaignOrThrow(adminId, campaignId);
  if (campaign.status !== "AWAITING_PAYMENT" || campaign.paymentStatus !== "PENDING") {
    throw new ConflictError("This campaign is not waiting for payment");
  }
  if (campaign.gatewayLinkUrl) {
    return { campaignId, url: campaign.gatewayLinkUrl, amount: money(campaign.totalAmount), reused: true };
  }
  const link = await createCampaignPaymentLink(campaign, body.notify);
  return { campaignId, url: link.url, amount: money(campaign.totalAmount), reused: false };
};

const createCampaignPaymentLink = async (campaign: CampaignRecord, notify: boolean) => {
  assertRazorpayConfigured();
  const tenant = await getTenantOrThrow(campaign.adminId);
  const link = await createPaymentLink({
    amount: toPaise(campaign.totalAmount ?? ZERO),
    currency: "INR",
    description: `Koowner WhatsApp campaign "${campaign.name}" - ${campaign.recipientCount} messages`,
    referenceId: campaign.id,
    customer: { name: tenant.adminProfile?.businessName ?? tenant.name, email: tenant.email, contact: razorpayContact(tenant.phone) },
    notify,
    expireBy: new Date(Date.now() + CAMPAIGN_PAYMENT_LINK_DAYS * DAY_MS),
    notes: { type: "campaign", campaignId: campaign.id, adminId: campaign.adminId },
  });

  await updateCampaign(campaign.id, { gatewayLinkId: link.id, gatewayLinkUrl: link.short_url });
  return { id: link.id, url: link.short_url };
};

const cancelLinkQuietly = async (campaign: Pick<MarketingCampaign, "id" | "gatewayLinkId" | "paymentStatus">) => {
  if (!campaign.gatewayLinkId || campaign.paymentStatus === "PAID" || !razorpayConfigured()) return;
  try {
    await cancelPaymentLink(campaign.gatewayLinkId);
  } catch (error) {
    logger.warn({ err: error, campaignId: campaign.id }, "Could not cancel the campaign payment link");
  }
};

const CANCELLABLE = ["DRAFT", "PENDING_REVIEW", "REJECTED", "AWAITING_PAYMENT", "SCHEDULED"] as const;

// Cancels before sending starts. Credit used and money paid come back as credit.
const cancelCampaign = async (campaign: CampaignRecord, reason: string | null) => {
  if (!(CANCELLABLE as readonly string[]).includes(campaign.status)) {
    throw new ConflictError("A campaign that is sending or finished cannot be cancelled");
  }

  const paid = campaign.paymentStatus === "PAID" || (campaign.status === "SCHEDULED" && campaign.paymentStatus === "NOT_REQUIRED");
  const giveBack = paid ? campaign.grossAmount ?? ZERO : campaign.status === "AWAITING_PAYMENT" ? campaign.creditApplied : ZERO;

  const changed = await prisma.$transaction(async (tx) => {
    const count = await transitionCampaign(campaign.id, [...CANCELLABLE], {
      status: "CANCELLED",
      cancelledAt: new Date(),
      cancelReason: reason,
      ...(paid && { creditIssued: giveBack }),
    }, tx);
    if (count && giveBack.greaterThan(0)) await addTenantCredit(campaign.adminId, giveBack, tx);
    return count;
  });
  if (!changed) throw new ConflictError("The campaign changed meanwhile; reload and try again");

  await cancelLinkQuietly(campaign);
  return { campaign: formatCampaign((await findCampaignById(campaign.id))!), credited: money(giveBack) };
};

export const cancelTenantCampaign = async (adminId: string, campaignId: string, reason?: string) =>
  cancelCampaign(await getOwnCampaignOrThrow(adminId, campaignId), reason ?? "Cancelled by the business");

export const setTenantCustomerConsent = async (adminId: string, customerId: string, body: CustomerConsentBody) => {
  const customer = await findCustomerOfTenant(customerId, adminId);
  if (!customer) throw new NotFoundError("Customer not found");

  if (!body.optIn && customer.whatsappOptIn) {
    const settings = await getMessagingSettings();
    await recordOptOut({
      adminId,
      customerId,
      phone: toWhatsAppNumber(customer.phone, settings.defaultCountryCode) ?? customer.phone,
      source: "TENANT",
    });
  }
  return setCustomerConsent(customerId, body.optIn);
};

// ---- Super admin: review ----

const reviewWhere = (query: CampaignReviewQuery, now = new Date()): Prisma.MarketingCampaignWhereInput => {
  const and: Prisma.MarketingCampaignWhereInput[] = [];
  const status = query.status ?? "PENDING_REVIEW";
  if (status !== "ALL") and.push({ status });
  else and.push({ status: { not: "DRAFT" } });

  if (query.search) {
    const contains = { contains: query.search, mode: "insensitive" as const };
    and.push({ OR: [{ name: contains }, { admin: { adminProfile: { is: { businessName: contains } } } }, { admin: { name: contains } }] });
  }
  if (query.industry) and.push({ admin: { adminProfile: { is: { industry: { code: query.industry } } } } });
  if (query.adminId) and.push({ adminId: query.adminId });
  if (query.submitted && query.submitted !== "all") {
    const window = resolveWindow({ range: query.submitted }, now);
    and.push({ submittedAt: { gte: window.from, lt: window.to } });
  }
  return { AND: and };
};

export const listCampaignsForReview = async (query: CampaignReviewQuery) => {
  const now = new Date();
  const orderBy: Prisma.MarketingCampaignOrderByWithRelationInput[] =
    query.sort === "newest"
      ? [{ submittedAt: "desc" }, { id: "desc" }]
      : query.sort === "most_messages"
        ? [{ recipientCount: "desc" }, { submittedAt: "asc" }]
        : [{ submittedAt: "asc" }, { id: "asc" }];

  // Quality and checks are live values, so filter them after loading.
  const rows = await findCampaigns(reviewWhere(query, now), orderBy, REVIEW_SCAN_LIMIT);
  const live = await checksFor(rows, now);
  const filtered = rows.filter((row) => {
    const entry = live.get(row.id)!;
    if (query.quality && entry.quality !== query.quality) return false;
    if (query.checks === "ALL_PASSED" && !entry.allPassed) return false;
    if (query.checks === "HAS_ISSUES" && entry.allPassed) return false;
    return true;
  });

  const { page, limit, skip } = getPagination(query);
  const [pending, pendingRows] = await Promise.all([
    countCampaigns({ status: "PENDING_REVIEW" }),
    findCampaigns({ status: "PENDING_REVIEW" }, [{ submittedAt: "asc" }], REVIEW_SCAN_LIMIT),
  ]);
  const pendingChecks = await checksFor(pendingRows, now);

  return {
    items: filtered.slice(skip, skip + limit).map((row) => {
      const entry = live.get(row.id)!;
      return {
        id: row.id,
        name: row.name,
        status: row.status,
        tenant: {
          id: row.admin.id,
          businessName: row.admin.adminProfile?.businessName ?? row.admin.name,
          industry: row.admin.adminProfile?.industry ?? null,
        },
        quality: entry.quality,
        audience: audienceLabel(row),
        messages: row.recipientCount,
        submittedAt: row.submittedAt,
        sendAt: row.sendAt,
        checks: { allPassed: entry.allPassed, issues: entry.issues, label: entry.label, items: entry.checks },
      };
    }),
    meta: {
      ...getPaginationMeta(filtered.length, page, limit),
      needsReview: pending,
      passedAllChecks: [...pendingChecks.values()].filter((entry) => entry.allPassed).length,
      truncated: rows.length === REVIEW_SCAN_LIMIT,
    },
  };
};

export const getCampaignForReview = async (campaignId: string) => {
  const campaign = await findCampaignById(campaignId);
  if (!campaign) throw new NotFoundError("Campaign not found");

  const now = new Date();
  const [live, stats, past, next, estimate] = await Promise.all([
    checksFor([campaign], now),
    tenantQualities([campaign.adminId], now),
    countReviewedCampaigns(campaign.adminId),
    findCampaigns({ status: "PENDING_REVIEW", id: { not: campaign.id } }, [{ submittedAt: "asc" }], 1),
    estimateCost(campaign.adminId, campaign.recipientCount, null),
  ]);
  const entry = live.get(campaign.id)!;
  const tenantStats = stats.get(campaign.adminId) ?? emptyStats();

  return {
    ...formatCampaign(campaign),
    checks: entry.checks,
    checksSummary: { allPassed: entry.allPassed, issues: entry.issues, label: entry.label },
    quality: entry.quality,
    estimatedCost: estimate,
    tenantStats: {
      windowDays: QUALITY_WINDOW_DAYS,
      sent: tenantStats.sent,
      deliveryRate: tenantStats.deliveryRate,
      optOutRate: tenantStats.optOutRate,
      pastCampaigns: past,
    },
    nextCampaignId: next[0]?.id ?? null,
  };
};

// Fixes the price, takes available credit, and moves to AWAITING_PAYMENT (or
// SCHEDULED when nothing is left to pay). actorId null = automatic approval.
export const approveCampaign = async (campaignId: string, actorId: string | null, options: { auto?: boolean } = {}) => {
  const campaign = await findCampaignById(campaignId);
  if (!campaign) throw new NotFoundError("Campaign not found");
  if (campaign.status !== "PENDING_REVIEW") throw new ConflictError("Only a campaign waiting for review can be approved");

  const settings = await getMessagingSettings();
  const audience = await resolveAudience(campaign, settings.defaultCountryCode);
  if (audience.length === 0) throw new ConflictError("No opted-in customers match this audience any more");

  const branch = campaign.branchId ? await findBranchOfTenant(campaign.branchId, campaign.adminId) : null;
  const price = new Prisma.Decimal(settings.campaignPricePerMessage);
  const gross = round2(price.mul(audience.length));

  const result = await prisma.$transaction(async (tx) => {
    const own = await tx.tenantMessagingSettings.findUnique({ where: { adminId: campaign.adminId } });
    const credit = Prisma.Decimal.min(own?.creditBalance ?? ZERO, gross);
    const tax = await tenantTax(gross.sub(credit), campaign.adminId, branch?.state ?? null);
    const free = tax.total.lessThanOrEqualTo(0);

    const changed = await transitionCampaign(campaign.id, ["PENDING_REVIEW"], {
      status: free ? "SCHEDULED" : "AWAITING_PAYMENT",
      recipientCount: audience.length,
      pricePerMessage: price,
      grossAmount: gross,
      creditApplied: credit,
      taxableAmount: tax.taxable,
      taxAmount: tax.tax,
      totalAmount: tax.total,
      paymentStatus: free ? "NOT_REQUIRED" : "PENDING",
      reviewedAt: new Date(),
      reviewedById: actorId,
      autoApproved: Boolean(options.auto),
      rejectionReason: null,
      reviewNote: null,
    }, tx);
    if (!changed) throw new ConflictError("The campaign changed meanwhile; reload and try again");
    if (credit.greaterThan(0)) {
      await tx.tenantMessagingSettings.update({
        where: { adminId: campaign.adminId },
        data: { creditBalance: { decrement: credit } },
      });
    }
    return { free, total: tax.total };
  });

  let approved = (await findCampaignById(campaign.id))!;
  let linkUrl: string | null = null;
  if (!result.free && razorpayConfigured()) {
    try {
      linkUrl = (await createCampaignPaymentLink(approved, false)).url;
      approved = (await findCampaignById(campaign.id))!;
    } catch (error) {
      logger.warn({ err: error, campaignId }, "Could not create the campaign payment link at approval");
    }
  }

  notifyOwner(
    campaign.adminId,
    `Your WhatsApp campaign "${campaign.name}" is approved`,
    result.free
      ? [`It is scheduled for ${formatIstDate(campaign.sendAt)} and will go to ${audience.length} customers. Your Koowner credit covered the cost.`]
      : [
          `It will go to ${audience.length} customers. Please pay INR ${money(result.total)} (incl. GST) so it can be sent on ${formatIstDate(campaign.sendAt)}.`,
          linkUrl ? `Pay here: ${linkUrl}` : "Open Marketing in the Koowner app to pay.",
        ]
  );

  return formatCampaign(approved);
};

export const rejectCampaign = async (campaignId: string, actorId: string, body: RejectCampaignBody) => {
  const campaign = await findCampaignById(campaignId);
  if (!campaign) throw new NotFoundError("Campaign not found");
  if (campaign.status !== "PENDING_REVIEW" && campaign.status !== "AWAITING_PAYMENT") {
    throw new ConflictError("Only a campaign waiting for review or payment can be rejected");
  }

  await prisma.$transaction(async (tx) => {
    const changed = await transitionCampaign(campaign.id, ["PENDING_REVIEW", "AWAITING_PAYMENT"], {
      status: "REJECTED",
      reviewedAt: new Date(),
      reviewedById: actorId,
      rejectionReason: body.reason,
      reviewNote: body.note ?? null,
      paymentStatus: "NOT_REQUIRED",
      gatewayLinkId: null,
      gatewayLinkUrl: null,
    }, tx);
    if (!changed) throw new ConflictError("The campaign changed meanwhile; reload and try again");
    if (campaign.status === "AWAITING_PAYMENT" && campaign.creditApplied.greaterThan(0)) {
      await addTenantCredit(campaign.adminId, campaign.creditApplied, tx);
    }
  });
  await cancelLinkQuietly(campaign);

  notifyOwner(campaign.adminId, `Your WhatsApp campaign "${campaign.name}" needs changes`, [
    `Reason: ${CAMPAIGN_REJECT_REASONS[body.reason]}.`,
    ...(body.note ? [`Note from Koowner: ${body.note}`] : []),
    "Edit the campaign in the Koowner app and submit it again.",
  ]);

  return formatCampaign((await findCampaignById(campaign.id))!);
};

export const approvePassedCampaigns = async (actorId: string, body: ApprovePassedBody) => {
  const rows = await findCampaigns(
    { status: "PENDING_REVIEW", ...(body.campaignIds && { id: { in: body.campaignIds } }) },
    [{ submittedAt: "asc" }],
    100
  );
  const live = await checksFor(rows);
  const approved: ReturnType<typeof formatCampaign>[] = [];
  const skipped: { id: string; name: string; reason: string }[] = [];

  for (const row of rows) {
    const entry = live.get(row.id)!;
    if (!entry.allPassed) {
      skipped.push({ id: row.id, name: row.name, reason: entry.checks.filter((c) => !c.passed).map((c) => c.label).join(", ") });
      continue;
    }
    try {
      approved.push(await approveCampaign(row.id, actorId));
    } catch (error) {
      skipped.push({ id: row.id, name: row.name, reason: (error as Error).message });
    }
  }

  if (body.campaignIds) {
    const found = new Set(rows.map((row) => row.id));
    for (const id of body.campaignIds) {
      if (!found.has(id)) skipped.push({ id, name: "", reason: "Not waiting for review" });
    }
  }

  return { approved, skipped };
};

const markPaid = async (
  campaign: Pick<MarketingCampaign, "id" | "status" | "paymentStatus">,
  data: Prisma.MarketingCampaignUncheckedUpdateManyInput
) => {
  if (campaign.status !== "AWAITING_PAYMENT" || campaign.paymentStatus !== "PENDING") {
    throw new ConflictError("This campaign is not waiting for payment");
  }
  const changed = await transitionCampaign(campaign.id, ["AWAITING_PAYMENT"], {
    status: "SCHEDULED",
    paymentStatus: "PAID",
    paidAt: new Date(),
    ...data,
  });
  if (!changed) throw new ConflictError("The campaign changed meanwhile; reload and try again");
};

export const markCampaignPaid = async (campaignId: string, actorId: string, body: MarkCampaignPaidBody) => {
  const campaign = await findCampaignById(campaignId);
  if (!campaign) throw new NotFoundError("Campaign not found");
  await markPaid(campaign, { paymentMethod: body.method, paymentReference: body.referenceNo ?? null, markedPaidById: actorId });
  await cancelLinkQuietly(campaign);
  return formatCampaign((await findCampaignById(campaign.id))!);
};

export const cancelCampaignByStaff = async (campaignId: string, reason: string) => {
  const campaign = await findCampaignById(campaignId);
  if (!campaign) throw new NotFoundError("Campaign not found");
  const result = await cancelCampaign(campaign, reason);
  notifyOwner(campaign.adminId, `Your WhatsApp campaign "${campaign.name}" was cancelled`, [
    `Reason: ${reason}`,
    ...(result.credited !== "0.00" ? [`INR ${result.credited} was added to your Koowner credit for the next campaign.`] : []),
  ]);
  return result;
};

// Razorpay payment_link.paid for a campaign. Returns null when the link is not a campaign's.
export const handleCampaignLinkPaid = async (
  linkId: string,
  payment: { id: string; amount: number; method?: string }
): Promise<{ status: "PROCESSED" | "IGNORED"; note?: string } | null> => {
  const campaign = await findCampaignByLinkId(linkId);
  if (!campaign) return null;
  if (campaign.gatewayPaymentId === payment.id) return { status: "IGNORED", note: "Already recorded" };
  if (toPaise(campaign.totalAmount ?? ZERO) !== payment.amount) {
    throw new Error(`Campaign ${campaign.id}: paid ${payment.amount} paise, expected ${toPaise(campaign.totalAmount ?? ZERO)}`);
  }
  if (campaign.status !== "AWAITING_PAYMENT") {
    throw new Error(`Campaign ${campaign.id} was paid while ${campaign.status}; refund or credit it by hand`);
  }

  await markPaid(campaign, { paymentMethod: "RAZORPAY", gatewayPaymentId: payment.id, paymentReference: payment.method ?? null });
  return { status: "PROCESSED" };
};

// ---- Webhook hooks: failures and STOP replies ----

// A campaign message that WhatsApp reports as failed is credited back.
export const onCampaignMessageFailed = async (logId: string, errorCode: string | null) => {
  const log = await findCampaignOfMessage(logId);
  if (!log?.campaign) return;
  const price = log.campaign.pricePerMessage ?? ZERO;

  if (price.greaterThan(0)) {
    await prisma.$transaction(async (tx) => {
      await addTenantCredit(log.campaign!.adminId, price, tx);
      await tx.marketingCampaign.update({ where: { id: log.campaign!.id }, data: { creditIssued: { increment: price } } });
    });
  }

  // 131050: the customer stopped marketing messages on WhatsApp.
  if (errorCode === "131050") {
    const message = await prisma.messageLog.findUnique({ where: { id: logId }, select: { customerId: true, recipient: true } });
    if (message?.customerId) {
      await recordOptOut({
        adminId: log.campaign.adminId,
        customerId: message.customerId,
        phone: message.recipient,
        source: "STOP_REPLY",
        campaignId: log.campaign.id,
      });
    }
  }
};

// An incoming WhatsApp message. STOP (or Meta's "Stop promotions" button) opts
// the customer out: of the salon whose message they answered, else of all salons.
export const handleIncomingMessage = async (message: Record<string, any>) => {
  const text = String(message.text?.body ?? message.button?.text ?? message.interactive?.button_reply?.title ?? "")
    .trim()
    .toUpperCase();
  if (!STOP_WORDS.includes(text) && text !== "STOP PROMOTIONS") return false;

  const from = String(message.from ?? "").replace(/\D/g, "");
  if (from.length < 10) return false;

  const context = message.context?.id ? await findMessageLogByProviderId(String(message.context.id)) : null;
  const customers = await findCustomersByPhoneSuffix(from.slice(-10), context?.adminId ?? undefined);
  let handled = 0;

  for (const customer of customers) {
    if (!customer.whatsappOptIn) continue;
    await recordOptOut({
      adminId: customer.adminId,
      customerId: customer.id,
      phone: from,
      source: "STOP_REPLY",
      campaignId: context?.customerId === customer.id ? context.campaignId : null,
    });
    handled++;
  }

  return handled > 0;
};
