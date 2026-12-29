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
import {
  approveCampaignController,
  approvePassedController,
  cancelCampaignController,
  costsController,
  exportCostsController,
  exportReviewCampaignsController,
  exportTenantHealthController,
  getReviewCampaignController,
  getTenantHealthController,
  healthOverviewController,
  listReviewCampaignsController,
  listTenantHealthController,
  markCampaignPaidController,
  messageOwnerController,
  rejectCampaignController,
  rejectReasonsController,
  updateTenantMessagingController,
} from "../controllers/campaign.controller.js";
import {
  approvePassedSchema,
  campaignIdParamSchema,
  campaignReviewQuerySchema,
  cancelCampaignSchema,
  costsQuerySchema,
  healthOverviewQuerySchema,
  healthTenantParamSchema,
  markCampaignPaidSchema,
  messageOwnerSchema,
  rejectCampaignSchema,
  tenantHealthDetailQuerySchema,
  tenantHealthQuerySchema,
  updateTenantMessagingSchema,
} from "../schemas/campaign.schema.js";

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

// ---- Messaging and health page: header cards ----
messagingRouter.get("/overview", validate({ query: healthOverviewQuerySchema }), healthOverviewController);

// ---- Needs review: tenant campaigns (fixed paths before /:campaignId) ----
const campaignParams = { params: campaignIdParamSchema };
const billingEdit = requirePermission(PermissionArea.BILLING, PermissionLevel.EDIT);

messagingRouter.get("/campaigns/reject-reasons", rejectReasonsController);
messagingRouter.get("/campaigns/export", validate({ query: campaignReviewQuerySchema }), exportReviewCampaignsController);
messagingRouter.post("/campaigns/approve-passed", canEdit, validate({ body: approvePassedSchema }), approvePassedController);
messagingRouter.get("/campaigns", validate({ query: campaignReviewQuerySchema }), listReviewCampaignsController);
messagingRouter.get("/campaigns/:campaignId", validate(campaignParams), getReviewCampaignController);
messagingRouter.post("/campaigns/:campaignId/approve", canEdit, validate(campaignParams), approveCampaignController);
messagingRouter.post("/campaigns/:campaignId/reject", canEdit, validate({ ...campaignParams, body: rejectCampaignSchema }), rejectCampaignController);
messagingRouter.post(
  "/campaigns/:campaignId/mark-paid",
  billingEdit,
  validate({ ...campaignParams, body: markCampaignPaidSchema }),
  markCampaignPaidController
);
messagingRouter.post("/campaigns/:campaignId/cancel", canManage, validate({ ...campaignParams, body: cancelCampaignSchema }), cancelCampaignController);

// ---- Tenant health ----
const healthParams = { params: healthTenantParamSchema };

messagingRouter.get("/tenant-health", validate({ query: tenantHealthQuerySchema }), listTenantHealthController);
messagingRouter.get("/tenant-health/export", validate({ query: tenantHealthQuerySchema }), exportTenantHealthController);
messagingRouter.get("/tenant-health/:adminId", validate({ ...healthParams, query: tenantHealthDetailQuerySchema }), getTenantHealthController);
messagingRouter.patch(
  "/tenant-health/:adminId",
  canManage,
  validate({ ...healthParams, body: updateTenantMessagingSchema }),
  updateTenantMessagingController
);
messagingRouter.post("/tenant-health/:adminId/message-owner", canEdit, validate({ ...healthParams, body: messageOwnerSchema }), messageOwnerController);

// ---- Costs ----
messagingRouter.get("/costs", validate({ query: costsQuerySchema }), costsController);
messagingRouter.get("/costs/export", validate({ query: costsQuerySchema }), exportCostsController);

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
