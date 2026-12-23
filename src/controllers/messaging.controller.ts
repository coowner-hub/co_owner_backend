import type { Request } from "express";

import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import { getAuditContext, recordAudit } from "../services/audit-log.service.js";
import {
  createTemplate,
  deleteTemplate,
  getMessagingByTenant,
  getMessagingSummary,
  getSettings,
  getTemplate,
  listMessageLogs,
  listPurposes,
  listTemplates,
  sendTestMessage,
  submitTemplateForReview,
  syncTemplates,
  updateSettings,
  updateTemplate,
} from "../services/messaging.service.js";
import { getSystemStatus } from "../services/system.service.js";
import { listWebhookEvents, retryWebhookEvent } from "../services/webhook.service.js";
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
import type { WebhookEventListQuery } from "../schemas/system.schema.js";

const param = (req: Request, name: string) => (req.params as Record<string, string>)[name]!;

const actorId = (req: Request) => {
  if (!req.user) throw new UnauthorizedError("Authentication required");
  return req.user.id;
};

const auditTemplate = (req: Request, action: AuditAction, template: { id: string; name: string }, details = {}) =>
  recordAudit(getAuditContext(req), {
    action,
    entity: AuditEntity.MESSAGE_TEMPLATE,
    entityId: template.id,
    targetLabel: template.name,
    ...details,
  });

// ---- Settings ----

export const getMessagingSettingsController = asyncHandler(async (_req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Messaging settings fetched", data: await getSettings() });
});

export const updateMessagingSettingsController = asyncHandler(async (req, res) => {
  const { settings, changes } = await updateSettings(req.body as UpdateMessagingSettingsBody);

  if (Object.keys(changes).length > 0) {
    await recordAudit(getAuditContext(req), {
      action: AuditAction.MESSAGING_SETTINGS_UPDATED,
      entity: AuditEntity.MESSAGING_SETTINGS,
      entityId: "1",
      changes,
    });
  }

  sendResponse(res, HttpStatus.OK, { message: "Messaging settings updated", data: settings });
});

// ---- Analytics ----

export const messagingSummaryController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Messaging summary fetched",
    data: await getMessagingSummary(req.query as unknown as MessagingSummaryQuery),
  });
});

export const messagingTenantsController = asyncHandler(async (req, res) => {
  const { items, meta } = await getMessagingByTenant(req.query as unknown as MessagingTenantsQuery);
  sendResponse(res, HttpStatus.OK, { message: "Messaging by tenant fetched", data: items, meta: { ...meta } });
});

export const messageLogsController = asyncHandler(async (req, res) => {
  const { items, meta } = await listMessageLogs(req.query as unknown as MessageLogQuery);
  sendResponse(res, HttpStatus.OK, { message: "Messages fetched", data: items, meta: { ...meta } });
});

// ---- Templates ----

export const listPurposesController = asyncHandler(async (_req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Message purposes fetched", data: listPurposes() });
});

export const listTemplatesController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Templates fetched",
    data: await listTemplates(req.query as unknown as TemplateListQuery),
  });
});

export const getTemplateController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Template fetched", data: await getTemplate(param(req, "templateId")) });
});

export const createTemplateController = asyncHandler(async (req, res) => {
  const template = (await createTemplate(req.body as CreateTemplateBody, actorId(req)))!;
  await auditTemplate(req, AuditAction.TEMPLATE_CREATED, template, {
    summary: `${template.category} ${template.language}${template.purpose ? ` for ${template.purpose}` : ""}`,
  });
  sendResponse(res, HttpStatus.CREATED, { message: "Template created as a draft", data: template });
});

export const updateTemplateController = asyncHandler(async (req, res) => {
  const body = req.body as UpdateTemplateBody;
  const { before, template } = await updateTemplate(param(req, "templateId"), body);

  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(body) as (keyof UpdateTemplateBody)[]) {
    const from = before[key as keyof typeof before];
    const to = template?.[key as keyof typeof template];
    if (JSON.stringify(from) !== JSON.stringify(to)) changes[key] = { from, to };
  }

  await auditTemplate(req, AuditAction.TEMPLATE_UPDATED, before, { changes });
  sendResponse(res, HttpStatus.OK, { message: "Template updated", data: template });
});

export const submitTemplateController = asyncHandler(async (req, res) => {
  const template = (await submitTemplateForReview(param(req, "templateId")))!;
  await auditTemplate(req, AuditAction.TEMPLATE_SUBMITTED, template, { metadata: { status: template.status } });
  sendResponse(res, HttpStatus.OK, { message: "Template sent to Meta for review", data: template });
});

export const syncTemplatesController = asyncHandler(async (req, res) => {
  const result = await syncTemplates();
  await recordAudit(getAuditContext(req), {
    action: AuditAction.TEMPLATES_SYNCED,
    entity: AuditEntity.MESSAGE_TEMPLATE,
    metadata: result,
  });
  sendResponse(res, HttpStatus.OK, { message: "Template review states synced from Meta", data: result });
});

export const deleteTemplateController = asyncHandler(async (req, res) => {
  const { template, outcome } = await deleteTemplate(param(req, "templateId"));
  await auditTemplate(req, AuditAction.TEMPLATE_DELETED, template, { metadata: { outcome } });
  sendResponse(res, HttpStatus.OK, {
    message: outcome === "DELETED" ? "Template deleted" : "Template disabled (it was used for messages, so it is kept)",
    data: { id: template.id, outcome },
  });
});

export const sendTestMessageController = asyncHandler(async (req, res) => {
  const result = await sendTestMessage(req.body as TestMessageBody, actorId(req));

  await recordAudit(getAuditContext(req), {
    action: AuditAction.TEST_MESSAGE_SENT,
    entity: AuditEntity.MESSAGE_LOG,
    entityId: "logId" in result ? result.logId : null,
    summary: `Test message: ${result.status.toLowerCase()}`,
    metadata: { templateId: (req.body as TestMessageBody).templateId },
  });

  sendResponse(res, result.status === "SENT" ? HttpStatus.CREATED : HttpStatus.BAD_GATEWAY, {
    message: result.status === "SENT" ? "Test message sent" : "The test message failed",
    data: result,
  });
});

// ---- System ----

export const systemStatusController = asyncHandler(async (_req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "System status fetched", data: await getSystemStatus() });
});

export const listWebhookEventsController = asyncHandler(async (req, res) => {
  const { items, meta } = await listWebhookEvents(req.query as unknown as WebhookEventListQuery);
  sendResponse(res, HttpStatus.OK, { message: "Webhook events fetched", data: items, meta: { ...meta } });
});

export const retryWebhookEventController = asyncHandler(async (req, res) => {
  const event = await retryWebhookEvent(param(req, "eventId"));

  await recordAudit(getAuditContext(req), {
    action: AuditAction.WEBHOOK_RETRIED,
    entity: AuditEntity.WEBHOOK_EVENT,
    entityId: event.id,
    summary: `${event.source} ${event.eventType}: ${event.status.toLowerCase()}`,
  });

  sendResponse(res, HttpStatus.OK, {
    message: event.status === "FAILED" ? "Retried; the event failed again" : `Retried: ${event.status.toLowerCase()}`,
    data: event,
  });
});
