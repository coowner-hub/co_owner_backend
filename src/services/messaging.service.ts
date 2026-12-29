import logger from "../config/logger.js";
import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { MessageStatus, MessageTemplate, TemplateCategory } from "../../generated/prisma/client.js";
import { MESSAGE_PURPOSES, countPlaceholders, type MessagePurpose } from "../constants/messaging.js";
import {
  WhatsAppApiError,
  asBadGateway,
  deleteMetaTemplate,
  listMetaTemplates,
  sendTemplateMessage,
  submitTemplate,
  toWhatsAppNumber,
  whatsappConfigured,
  whatsappTemplatesConfigured,
} from "../integrations/whatsapp.js";
import {
  createMessageLog,
  findApprovedTemplateForPurpose,
  findMessageLogPage,
  findMessagesForDailySeries,
  findTemplateById,
  findTemplates,
  findTenantsByIds,
  getMessagingSettings,
  groupMessagesByPurpose,
  groupMessagesByStatus,
  groupMessagesByTenant,
  updateMessageLog,
  updateMessagingSettings,
} from "../repositories/messaging.repository.js";
import type {
  CreateTemplateBody,
  MessageLogQuery,
  MessagingSummaryQuery,
  MessagingTenantsQuery,
  TemplateListQuery,
  TestMessageBody,
  UpdateMessagingSettingsBody,
  UpdateTemplateBody,
} from "../schemas/messaging.schema.js";
import { onCampaignMessageFailed } from "./campaign.service.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { getPagination, getPaginationMeta } from "../utils/pagination.js";

const DAY_MS = 24 * 60 * 60 * 1000;

// ---- Settings ----

const formatSettings = (settings: Awaited<ReturnType<typeof getMessagingSettings>>) => ({
  ...settings,
  whatsappConfigured: whatsappConfigured(),
  templatesConfigured: whatsappTemplatesConfigured(),
});

export const getSettings = async () => formatSettings(await getMessagingSettings());

export const updateSettings = async (body: UpdateMessagingSettingsBody) => {
  if (body.whatsappEnabled && !whatsappConfigured()) {
    throw new BadRequestError(
      "WhatsApp is not configured on the server. Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID first"
    );
  }

  const before = await getMessagingSettings();
  const after = await updateMessagingSettings(body);

  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(body) as (keyof UpdateMessagingSettingsBody)[]) {
    const from = String(before[key]);
    const to = String(after[key]);
    if (from !== to) changes[key] = { from: before[key], to: after[key] };
  }

  return { settings: formatSettings(after), changes };
};

// ---- Sending ----

export type SendResult =
  | { status: "SENT"; logId: string; recipient: string }
  | { status: "FAILED"; logId: string; recipient: string; error: string }
  | { status: "SKIPPED"; reason: string };

const categoryRate = (
  settings: Awaited<ReturnType<typeof getMessagingSettings>>,
  category: string | null | undefined
) => {
  switch (category?.toUpperCase()) {
    case "MARKETING":
      return settings.marketingRate;
    case "UTILITY":
      return settings.utilityRate;
    case "AUTHENTICATION":
      return settings.authenticationRate;
    default:
      return null; // service conversations are free
  }
};

// Send one approved template and log it. Never throws for a delivery
// failure: the result says what happened.
const sendWithTemplate = async (
  template: MessageTemplate,
  input: {
    to: string;
    variables: string[];
    adminId?: string | null;
    branchId?: string | null;
    purpose?: string | null;
    sentById?: string | null;
  }
): Promise<SendResult> => {
  const log = await createMessageLog({
    adminId: input.adminId ?? null,
    branchId: input.branchId ?? null,
    templateId: template.id,
    templateName: template.name,
    purpose: input.purpose ?? template.purpose,
    category: template.category,
    recipient: input.to,
    variables: input.variables,
    status: "QUEUED",
    sentById: input.sentById ?? null,
  });

  try {
    const providerMessageId = await sendTemplateMessage({
      to: input.to,
      templateName: template.name,
      language: template.language,
      bodyParams: input.variables,
    });

    await updateMessageLog(log.id, { status: "SENT", providerMessageId, sentAt: new Date() });
    return { status: "SENT", logId: log.id, recipient: input.to };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await updateMessageLog(log.id, {
      status: "FAILED",
      failedAt: new Date(),
      errorCode: error instanceof WhatsAppApiError ? error.code : null,
      errorMessage: message.slice(0, 500),
    });
    logger.warn({ err: error, logId: log.id }, "WhatsApp send failed");
    return { status: "FAILED", logId: log.id, recipient: input.to, error: message.slice(0, 500) };
  }
};

// Send a system message (billing reminder, nudge, ticket reply). Skipped,
// with a reason, when WhatsApp is off, there is no approved template for the
// purpose, or the phone number is missing.
export const sendForPurpose = async (
  purpose: MessagePurpose,
  input: { phone: string | null | undefined; variables: string[]; adminId?: string | null; branchId?: string | null; sentById?: string | null }
): Promise<SendResult> => {
  const settings = await getMessagingSettings();

  if (!settings.whatsappEnabled) return { status: "SKIPPED", reason: "WhatsApp sending is switched off" };
  if (!whatsappConfigured()) return { status: "SKIPPED", reason: "WhatsApp is not configured on the server" };

  const template = await findApprovedTemplateForPurpose(purpose);
  if (!template) return { status: "SKIPPED", reason: `No approved template for ${purpose}` };

  const to = toWhatsAppNumber(input.phone, settings.defaultCountryCode);
  if (!to) return { status: "SKIPPED", reason: "No valid WhatsApp number" };

  return sendWithTemplate(template, { ...input, to, purpose });
};

export const sendTestMessage = async (body: TestMessageBody, actorId: string) => {
  const settings = await getMessagingSettings();
  if (!whatsappConfigured()) throw new BadRequestError("WhatsApp is not configured on the server");

  const template = await prisma.messageTemplate.findUnique({ where: { id: body.templateId } });
  if (!template) throw new NotFoundError("Template not found");
  if (template.status !== "APPROVED") throw new ConflictError("Only an APPROVED template can be sent");

  const expected = countPlaceholders(template.bodyText) ?? 0;
  if (body.variables.length !== expected) {
    throw new BadRequestError(`This template needs ${expected} variable(s), ${body.variables.length} given`);
  }

  const to = toWhatsAppNumber(body.to, settings.defaultCountryCode);
  if (!to) throw new BadRequestError("Invalid phone number");

  return sendWithTemplate(template, { to, variables: body.variables, sentById: actorId, purpose: "TEST" });
};

// ---- Webhook: delivery status and template review ----

interface StatusUpdate {
  id: string;
  status: string;
  timestamp?: string;
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
  pricing?: { billable?: boolean; category?: string };
}

const STATUS_RANK: Record<MessageStatus, number> = { QUEUED: 0, SENT: 1, DELIVERED: 2, READ: 3, FAILED: 4 };

export const applyStatusUpdate = async (update: StatusUpdate) => {
  const log = await prisma.messageLog.findUnique({ where: { providerMessageId: update.id } });
  if (!log) return false;

  const status = update.status.toUpperCase() as MessageStatus;
  if (!(status in STATUS_RANK)) return false;

  const at = update.timestamp ? new Date(Number(update.timestamp) * 1000) : new Date();
  const data: Prisma.MessageLogUncheckedUpdateInput = {};

  // Webhooks can arrive out of order: never move a message backwards.
  if (STATUS_RANK[status] > STATUS_RANK[log.status] || (status === "FAILED" && log.status !== "FAILED")) {
    data.status = status;
  }

  if (status === "SENT" && !log.sentAt) data.sentAt = at;
  if (status === "DELIVERED") data.deliveredAt = log.deliveredAt ?? at;
  if (status === "READ") {
    data.readAt = log.readAt ?? at;
    if (!log.deliveredAt) data.deliveredAt = at;
  }
  if (status === "FAILED") {
    const error = update.errors?.[0];
    data.failedAt = at;
    data.errorCode = error?.code != null ? String(error.code) : null;
    data.errorMessage = (error?.error_data?.details ?? error?.message ?? error?.title ?? "Failed").slice(0, 500);
  }

  if (update.pricing) {
    const settings = await getMessagingSettings();
    data.billable = update.pricing.billable ?? null;
    data.pricingCategory = update.pricing.category ?? null;
    const rate = update.pricing.billable ? categoryRate(settings, update.pricing.category) : null;
    data.cost = rate ?? (update.pricing.billable === false ? new Prisma.Decimal(0) : null);
  }

  if (Object.keys(data).length === 0) return false;
  await updateMessageLog(log.id, data);

  // A campaign message the tenant paid for: credit it back (once).
  if (data.status === "FAILED" && log.campaignId) {
    await onCampaignMessageFailed(log.id, (data.errorCode as string | null | undefined) ?? null);
  }
  return true;
};

const TEMPLATE_STATUS_MAP: Record<string, MessageTemplate["status"]> = {
  APPROVED: "APPROVED",
  PENDING: "PENDING",
  IN_APPEAL: "PENDING",
  REJECTED: "REJECTED",
  PAUSED: "PAUSED",
  DISABLED: "DISABLED",
  FLAGGED: "PAUSED",
  PENDING_DELETION: "DISABLED",
  DELETED: "DISABLED",
};

export const applyTemplateStatusUpdate = async (update: {
  event?: string;
  message_template_id?: number | string;
  message_template_name?: string;
  message_template_language?: string;
  reason?: string | null;
}) => {
  const status = update.event ? TEMPLATE_STATUS_MAP[update.event.toUpperCase()] : undefined;
  if (!status) return false;

  const providerId = update.message_template_id != null ? String(update.message_template_id) : null;
  const template = await prisma.messageTemplate.findFirst({
    where: {
      OR: [
        ...(providerId ? [{ providerTemplateId: providerId }] : []),
        ...(update.message_template_name
          ? [{ name: update.message_template_name, language: update.message_template_language ?? "en" }]
          : []),
      ],
    },
  });
  if (!template) return false;

  await prisma.messageTemplate.update({
    where: { id: template.id },
    data: {
      status,
      providerTemplateId: providerId ?? template.providerTemplateId,
      rejectionReason: status === "REJECTED" ? (update.reason ?? "Rejected by Meta") : null,
      lastSyncedAt: new Date(),
    },
  });
  return true;
};

// ---- Templates ----

const checkTemplate = (input: {
  bodyText: string;
  exampleValues: string[];
  purpose?: string | null;
}) => {
  const count = countPlaceholders(input.bodyText);

  if (count === null) {
    throw new BadRequestError("Number the placeholders {{1}}, {{2}} ... in order, without gaps");
  }

  if (count > 0 && input.exampleValues.length !== count) {
    throw new BadRequestError(`Give one example value for each placeholder (${count} needed)`);
  }

  if (input.purpose) {
    const needed = MESSAGE_PURPOSES[input.purpose as MessagePurpose].variables;
    if (needed.length !== count) {
      throw new BadRequestError(
        `${input.purpose} templates use ${needed.length} variable(s): ${needed.map((name, i) => `{{${i + 1}}} ${name}`).join(", ")}`
      );
    }
  }
};

export const listPurposes = () =>
  Object.entries(MESSAGE_PURPOSES).map(([key, value]) => ({
    key,
    label: value.label,
    variables: value.variables.map((name, index) => ({ placeholder: `{{${index + 1}}}`, name })),
  }));

export const listTemplates = (query: TemplateListQuery) =>
  findTemplates({
    adminId: null, // tenant campaign templates are reviewed with their campaign
    ...(query.status && { status: query.status }),
    ...(query.category && { category: query.category }),
    ...(query.search && { name: { contains: query.search.toLowerCase() } }),
  });

const assertPurposeFree = async (purpose: string | null | undefined, templateId?: string) => {
  if (!purpose) return;
  const holder = await prisma.messageTemplate.findFirst({
    where: { purpose, ...(templateId && { id: { not: templateId } }) },
    select: { name: true },
  });
  if (holder) throw new ConflictError(`Template ${holder.name} is already used for ${purpose}. Unlink it first`);
};

export const createTemplate = async (body: CreateTemplateBody, actorId: string) => {
  checkTemplate(body);
  await assertPurposeFree(body.purpose);

  const exists = await prisma.messageTemplate.findUnique({
    where: { name_language: { name: body.name, language: body.language } },
  });
  if (exists) throw new ConflictError(`A template named ${body.name} (${body.language}) already exists`);

  const template = await prisma.messageTemplate.create({
    data: {
      name: body.name,
      language: body.language,
      category: body.category,
      purpose: body.purpose ?? null,
      headerText: body.headerText ?? null,
      bodyText: body.bodyText,
      footerText: body.footerText ?? null,
      exampleValues: body.exampleValues,
      createdById: actorId,
    },
  });

  return findTemplateById(template.id);
};

const getTemplateOrThrow = async (templateId: string) => {
  const template = await prisma.messageTemplate.findUnique({ where: { id: templateId } });
  if (!template) throw new NotFoundError("Template not found");
  return template;
};

export const getTemplate = async (templateId: string) => {
  const template = await findTemplateById(templateId);
  if (!template) throw new NotFoundError("Template not found");
  return template;
};

export const updateTemplate = async (templateId: string, body: UpdateTemplateBody) => {
  const template = await getTemplateOrThrow(templateId);
  const changesContent =
    body.bodyText !== undefined ||
    body.headerText !== undefined ||
    body.footerText !== undefined ||
    body.exampleValues !== undefined ||
    body.category !== undefined;

  // Meta reviews the content: an approved or pending template cannot be edited.
  if (changesContent && template.status !== "DRAFT" && template.status !== "REJECTED") {
    throw new ConflictError("Only DRAFT or REJECTED templates can be edited. Create a new template instead");
  }

  const next = {
    bodyText: body.bodyText ?? template.bodyText,
    exampleValues: body.exampleValues ?? template.exampleValues,
    purpose: body.purpose === undefined ? template.purpose : body.purpose,
  };
  checkTemplate(next);
  if (body.purpose !== undefined) await assertPurposeFree(body.purpose, template.id);

  await prisma.messageTemplate.update({
    where: { id: template.id },
    data: {
      ...(body.category && { category: body.category }),
      ...(body.purpose !== undefined && { purpose: body.purpose }),
      ...(body.headerText !== undefined && { headerText: body.headerText }),
      ...(body.bodyText !== undefined && { bodyText: body.bodyText }),
      ...(body.footerText !== undefined && { footerText: body.footerText }),
      ...(body.exampleValues !== undefined && { exampleValues: body.exampleValues }),
      // An edited rejected template goes back to draft for another review.
      ...(changesContent && template.status === "REJECTED" && { status: "DRAFT", rejectionReason: null }),
    },
  });

  return { before: template, template: await findTemplateById(template.id) };
};

export const submitTemplateForReview = async (templateId: string) => {
  const template = await getTemplateOrThrow(templateId);

  if (template.status !== "DRAFT") {
    throw new ConflictError(`This template is ${template.status}. Only a DRAFT can be submitted`);
  }

  const result = await submitTemplate(template).catch(asBadGateway);
  const status = TEMPLATE_STATUS_MAP[result.status?.toUpperCase()] ?? "PENDING";

  await prisma.messageTemplate.update({
    where: { id: template.id },
    data: { status, providerTemplateId: result.id, submittedAt: new Date(), lastSyncedAt: new Date() },
  });

  return findTemplateById(template.id);
};

// Pull review states from Meta for the templates we know.
export const syncTemplates = async () => {
  const remote = await listMetaTemplates().catch(asBadGateway);
  let updated = 0;

  for (const item of remote) {
    const status = TEMPLATE_STATUS_MAP[item.status?.toUpperCase()];
    if (!status) continue;

    const { count } = await prisma.messageTemplate.updateMany({
      where: { OR: [{ providerTemplateId: item.id }, { name: item.name, language: item.language }] },
      data: {
        status,
        providerTemplateId: item.id,
        rejectionReason: status === "REJECTED" ? (item.rejected_reason ?? "Rejected by Meta") : null,
        lastSyncedAt: new Date(),
      },
    });
    updated += count;
  }

  return { remoteTemplates: remote.length, updated };
};

// Delete a template. Once used for messages it is only disabled, so the
// message history keeps its template.
export const deleteTemplate = async (templateId: string) => {
  const template = await getTemplateOrThrow(templateId);

  if (template.providerTemplateId) await deleteMetaTemplate(template.name).catch(asBadGateway);

  const used = await prisma.messageLog.count({ where: { templateId: template.id } });

  if (used > 0) {
    await prisma.messageTemplate.update({
      where: { id: template.id },
      data: { status: "DISABLED", purpose: null },
    });
    return { template, outcome: "DISABLED" as const };
  }

  await prisma.messageTemplate.delete({ where: { id: template.id } });
  return { template, outcome: "DELETED" as const };
};

// ---- Analytics ----

const rangeWhere = (query: { from?: Date; to?: Date; adminId?: string }): Prisma.MessageLogWhereInput => {
  const to = query.to ?? new Date();
  const from = query.from ?? new Date(to.getTime() - 30 * DAY_MS);
  return { createdAt: { gte: from, lte: to }, ...(query.adminId && { adminId: query.adminId }) };
};

const counts = (rows: { status: MessageStatus; _count: { _all: number } }[]) => {
  const by = Object.fromEntries(rows.map((row) => [row.status, row._count._all])) as Partial<Record<MessageStatus, number>>;
  const queued = by.QUEUED ?? 0;
  const sent = by.SENT ?? 0;
  const delivered = by.DELIVERED ?? 0;
  const read = by.READ ?? 0;
  const failed = by.FAILED ?? 0;
  const attempted = sent + delivered + read + failed;
  const reached = delivered + read;

  return {
    total: attempted + queued,
    queued,
    sent: attempted - failed, // accepted by WhatsApp
    delivered: reached,
    read,
    failed,
    deliveryRate: attempted ? Number(((reached / attempted) * 100).toFixed(1)) : null,
    readRate: reached ? Number(((read / reached) * 100).toFixed(1)) : null,
    failureRate: attempted ? Number(((failed / attempted) * 100).toFixed(1)) : null,
  };
};

const istDay = (date: Date) => new Date(date.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

export const getMessagingSummary = async (query: MessagingSummaryQuery) => {
  const where = rangeWhere(query);
  const [byStatus, byPurpose, series, settings] = await Promise.all([
    groupMessagesByStatus(where),
    groupMessagesByPurpose(where),
    findMessagesForDailySeries(where),
    getMessagingSettings(),
  ]);

  const purposes = new Map<string, { status: MessageStatus; _count: { _all: number } }[]>();
  for (const row of byPurpose) {
    const key = row.purpose ?? "OTHER";
    purposes.set(key, [...(purposes.get(key) ?? []), row]);
  }

  const days = new Map<string, { date: string; sent: number; failed: number }>();
  for (const row of series) {
    const date = istDay(row.createdAt);
    const day = days.get(date) ?? { date, sent: 0, failed: 0 };
    if (row.status === "FAILED") day.failed++;
    else if (row.status !== "QUEUED") day.sent++;
    days.set(date, day);
  }

  const cost = byStatus.reduce((sum, row) => sum.add(row._sum.cost ?? 0), new Prisma.Decimal(0));

  return {
    range: where.createdAt,
    whatsappEnabled: settings.whatsappEnabled,
    whatsappConfigured: whatsappConfigured(),
    ...counts(byStatus),
    cost: cost.toFixed(2),
    currency: "INR",
    byPurpose: [...purposes.entries()].map(([purpose, rows]) => ({ purpose, ...counts(rows) })),
    byDay: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
};

export const getMessagingByTenant = async (query: MessagingTenantsQuery) => {
  const where = { ...rangeWhere(query), adminId: query.adminId ?? { not: null } };
  const rows = await groupMessagesByTenant(where);

  const tenants = new Map<string, { status: MessageStatus; _count: { _all: number }; _sum: { cost: Prisma.Decimal | null } }[]>();
  for (const row of rows) {
    if (!row.adminId) continue;
    tenants.set(row.adminId, [...(tenants.get(row.adminId) ?? []), row]);
  }

  const summaries = [...tenants.entries()]
    .map(([adminId, list]) => ({
      adminId,
      ...counts(list),
      cost: list.reduce((sum, row) => sum.add(row._sum.cost ?? 0), new Prisma.Decimal(0)).toFixed(2),
    }))
    // Worst delivery first: that is where staff need to look.
    .sort((a, b) => (b.failureRate ?? 0) - (a.failureRate ?? 0) || b.total - a.total);

  const { page, limit, skip } = getPagination(query);
  const slice = summaries.slice(skip, skip + limit);
  const people = new Map((await findTenantsByIds(slice.map((row) => row.adminId))).map((t) => [t.id, t]));

  return {
    items: slice.map((row) => {
      const tenant = people.get(row.adminId);
      return {
        tenant: tenant
          ? { id: tenant.id, name: tenant.name, businessName: tenant.adminProfile?.businessName ?? null, phone: tenant.phone }
          : { id: row.adminId, name: null, businessName: null, phone: null },
        ...row,
        // Quality as WhatsApp sees it: many failures hurt the number's rating.
        quality:
          row.failureRate === null ? "UNKNOWN" : row.failureRate >= 20 ? "LOW" : row.failureRate >= 5 ? "MEDIUM" : "HIGH",
      };
    }),
    meta: getPaginationMeta(summaries.length, page, limit),
  };
};

export const listMessageLogs = async (query: MessageLogQuery) => {
  const where: Prisma.MessageLogWhereInput = {
    ...rangeWhere(query),
    ...(query.branchId && { branchId: query.branchId }),
    ...(query.status && { status: query.status }),
    ...(query.purpose && { purpose: query.purpose }),
    ...(query.search && {
      OR: [
        { recipient: { contains: query.search.replace(/\D/g, "") || query.search } },
        { templateName: { contains: query.search.toLowerCase() } },
        { admin: { adminProfile: { is: { businessName: { contains: query.search, mode: "insensitive" } } } } },
      ],
    }),
  };

  const { page, limit, skip } = getPagination(query);
  const { rows, total } = await findMessageLogPage(where, skip, limit);
  return { items: rows, meta: getPaginationMeta(total, page, limit) };
};

export type { TemplateCategory };
