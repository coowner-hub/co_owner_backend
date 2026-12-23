import { Router } from "express";

import { authenticate, requirePasswordChangeComplete } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../middlewares/require-permission.middleware.js";
import validate from "../middlewares/validate.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";
import {
  createTemplateSchema,
  messageLogQuerySchema,
  messagingSummaryQuerySchema,
  messagingTenantsQuerySchema,
  templateIdParamSchema,
  templateListQuerySchema,
  testMessageSchema,
  updateMessagingSettingsSchema,
  updateTemplateSchema,
} from "../schemas/messaging.schema.js";
import { webhookEventIdParamSchema, webhookEventListQuerySchema } from "../schemas/system.schema.js";
import {
  createTemplateController,
  deleteTemplateController,
  getMessagingSettingsController,
  getTemplateController,
  listPurposesController,
  listTemplatesController,
  listWebhookEventsController,
  messageLogsController,
  messagingSummaryController,
  messagingTenantsController,
  retryWebhookEventController,
  sendTestMessageController,
  submitTemplateController,
  syncTemplatesController,
  systemStatusController,
  updateMessagingSettingsController,
  updateTemplateController,
} from "../controllers/messaging.controller.js";

const guard = [authenticate, requirePasswordChangeComplete, requirePermission(PermissionArea.MESSAGING, PermissionLevel.VIEW)];
const canEdit = requirePermission(PermissionArea.MESSAGING, PermissionLevel.EDIT);
const canManage = requirePermission(PermissionArea.MESSAGING, PermissionLevel.FULL);
const templateParams = { params: templateIdParamSchema };

// ---- /api/v1/super-admin/messaging ----

export const messagingRouter = Router();
messagingRouter.use(...guard);

messagingRouter.get("/summary", validate({ query: messagingSummaryQuerySchema }), messagingSummaryController);
messagingRouter.get("/tenants", validate({ query: messagingTenantsQuerySchema }), messagingTenantsController);
messagingRouter.get("/logs", validate({ query: messageLogQuerySchema }), messageLogsController);

messagingRouter.get("/settings", getMessagingSettingsController);
messagingRouter.put("/settings", canManage, validate({ body: updateMessagingSettingsSchema }), updateMessagingSettingsController);

messagingRouter.get("/purposes", listPurposesController);
messagingRouter.get("/templates", validate({ query: templateListQuerySchema }), listTemplatesController);
messagingRouter.post("/templates", canEdit, validate({ body: createTemplateSchema }), createTemplateController);
messagingRouter.post("/templates/sync", canEdit, syncTemplatesController);
messagingRouter.get("/templates/:templateId", validate(templateParams), getTemplateController);
messagingRouter.patch("/templates/:templateId", canEdit, validate({ ...templateParams, body: updateTemplateSchema }), updateTemplateController);
messagingRouter.post("/templates/:templateId/submit", canEdit, validate(templateParams), submitTemplateController);
messagingRouter.delete("/templates/:templateId", canManage, validate(templateParams), deleteTemplateController);

messagingRouter.post("/test", canEdit, validate({ body: testMessageSchema }), sendTestMessageController);

// ---- /api/v1/super-admin/system ----

export const systemRouter = Router();
systemRouter.use(...guard);

systemRouter.get("/status", systemStatusController);
systemRouter.get("/webhook-events", validate({ query: webhookEventListQuerySchema }), listWebhookEventsController);
systemRouter.post(
  "/webhook-events/:eventId/retry",
  canManage,
  validate({ params: webhookEventIdParamSchema }),
  retryWebhookEventController
);
