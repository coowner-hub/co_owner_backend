import type { Request, Response } from "express";

import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import { CAMPAIGN_REJECT_REASONS } from "../constants/campaigns.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import { auditTenantAction, getAuditContext, recordAudit } from "../services/audit-log.service.js";
import {
  approveCampaign,
  approvePassedCampaigns,
  cancelCampaignByStaff,
  cancelTenantCampaign,
  createTenantCampaign,
  estimateCampaign,
  getCampaignForReview,
  getTenantCampaign,
  getTenantMarketing,
  listCampaignsForReview,
  listTenantCampaigns,
  markCampaignPaid,
  payTenantCampaign,
  rejectCampaign,
  setTenantCustomerConsent,
  submitTenantCampaign,
  updateTenantCampaign,
} from "../services/campaign.service.js";
import {
  exportCampaignsCsv,
  exportCostsCsv,
  exportTenantHealthCsv,
  getCosts,
  getHealthOverview,
  getTenantHealth,
  listTenantHealth,
  messageTenantOwner,
  updateTenantMessaging,
} from "../services/messaging-health.service.js";
import type {
  ApprovePassedBody,
  CampaignReviewQuery,
  CancelCampaignBody,
  CostsQuery,
  CreateCampaignBody,
  CustomerConsentBody,
  EstimateCampaignBody,
  HealthOverviewQuery,
  MarkCampaignPaidBody,
  MessageOwnerBody,
  PayCampaignBody,
  RejectCampaignBody,
  TenantCampaignListQuery,
  TenantCancelCampaignBody,
  TenantHealthDetailQuery,
  TenantHealthQuery,
  UpdateCampaignBody,
  UpdateTenantMessagingBody,
} from "../schemas/campaign.schema.js";

const param = (req: Request, name: string) => (req.params as Record<string, string>)[name]!;

const userId = (req: Request) => {
  if (!req.user) throw new UnauthorizedError("Authentication required");
  return req.user.id;
};

const sendCsv = (res: Response, name: string, csv: string) => {
  res
    .status(HttpStatus.OK)
    .setHeader("Content-Type", "text/csv; charset=utf-8")
    .setHeader("Content-Disposition", `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`)
    .send(csv);
};

const auditCampaign = (
  req: Request,
  action: AuditAction,
  campaign: { id: string; name: string; tenant: { id: string; businessName: string | null } },
  summary?: string
) =>
  recordAudit(getAuditContext(req), {
    action,
    entity: AuditEntity.MARKETING_CAMPAIGN,
    entityId: campaign.id,
    adminId: campaign.tenant.id,
    targetLabel: `${campaign.name} (${campaign.tenant.businessName ?? "tenant"})`,
    summary,
  });

// ---- Tenant app (/api/v1/marketing), business owner only ----

export const tenantMarketingController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Marketing settings fetched", data: await getTenantMarketing(userId(req)) });
});

export const estimateCampaignController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Audience and cost estimated",
    data: await estimateCampaign(userId(req), req.body as EstimateCampaignBody),
  });
});

export const listTenantCampaignsController = asyncHandler(async (req, res) => {
  const result = await listTenantCampaigns(userId(req), req.query as unknown as TenantCampaignListQuery);
  sendResponse(res, HttpStatus.OK, { message: "Campaigns fetched", data: result.items, meta: { ...result.meta } });
});

export const createTenantCampaignController = asyncHandler(async (req, res) => {
  const id = userId(req);
  sendResponse(res, HttpStatus.CREATED, {
    message: "Campaign saved as a draft",
    data: await createTenantCampaign(id, id, req.body as CreateCampaignBody),
  });
});

export const getTenantCampaignController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Campaign fetched", data: await getTenantCampaign(userId(req), param(req, "campaignId")) });
});

export const updateTenantCampaignController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Campaign updated",
    data: await updateTenantCampaign(userId(req), param(req, "campaignId"), req.body as UpdateCampaignBody),
  });
});

export const submitTenantCampaignController = asyncHandler(async (req, res) => {
  const data = await submitTenantCampaign(userId(req), param(req, "campaignId"));
  sendResponse(res, HttpStatus.OK, {
    message: data.status === "PENDING_REVIEW" ? "Campaign sent for review" : "Campaign approved automatically",
    data,
  });
});

export const payTenantCampaignController = asyncHandler(async (req, res) => {
  const data = await payTenantCampaign(userId(req), param(req, "campaignId"), req.body as PayCampaignBody);
  sendResponse(res, data.reused ? HttpStatus.OK : HttpStatus.CREATED, { message: "Payment link ready", data });
});

export const cancelTenantCampaignController = asyncHandler(async (req, res) => {
  const body = req.body as TenantCancelCampaignBody;
  sendResponse(res, HttpStatus.OK, {
    message: "Campaign cancelled",
    data: await cancelTenantCampaign(userId(req), param(req, "campaignId"), body.reason),
  });
});

export const customerConsentController = asyncHandler(async (req, res) => {
  const body = req.body as CustomerConsentBody;
  sendResponse(res, HttpStatus.OK, {
    message: body.optIn ? "Customer opted in to WhatsApp offers" : "Customer opted out of WhatsApp offers",
    data: await setTenantCustomerConsent(userId(req), param(req, "customerId"), body),
  });
});

// ---- Super admin: header cards ----

export const healthOverviewController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Messaging overview fetched",
    data: await getHealthOverview(req.query as unknown as HealthOverviewQuery),
  });
});

// ---- Super admin: review queue ----

export const rejectReasonsController = asyncHandler(async (_req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Reject reasons fetched",
    data: Object.entries(CAMPAIGN_REJECT_REASONS).map(([key, label]) => ({ key, label })),
  });
});

export const listReviewCampaignsController = asyncHandler(async (req, res) => {
  const result = await listCampaignsForReview(req.query as unknown as CampaignReviewQuery);
  sendResponse(res, HttpStatus.OK, { message: "Campaigns fetched", data: result.items, meta: { ...result.meta } });
});

export const exportReviewCampaignsController = asyncHandler(async (req, res) => {
  sendCsv(res, "campaigns", await exportCampaignsCsv(req.query as unknown as CampaignReviewQuery));
});

export const getReviewCampaignController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Campaign fetched", data: await getCampaignForReview(param(req, "campaignId")) });
});

export const approveCampaignController = asyncHandler(async (req, res) => {
  const data = await approveCampaign(param(req, "campaignId"), userId(req));
  await auditCampaign(req, AuditAction.CAMPAIGN_APPROVED, data, `${data.recipientCount} messages, INR ${data.price.totalAmount}`);
  sendResponse(res, HttpStatus.OK, {
    message: data.status === "SCHEDULED" ? "Campaign approved and scheduled" : "Campaign approved; waiting for the owner's payment",
    data,
  });
});

export const approvePassedController = asyncHandler(async (req, res) => {
  const data = await approvePassedCampaigns(userId(req), req.body as ApprovePassedBody);
  for (const campaign of data.approved) {
    await auditCampaign(req, AuditAction.CAMPAIGN_APPROVED, campaign, "Bulk approval (all checks passed)");
  }
  sendResponse(res, HttpStatus.OK, { message: `${data.approved.length} campaign(s) approved`, data });
});

export const rejectCampaignController = asyncHandler(async (req, res) => {
  const body = req.body as RejectCampaignBody;
  const data = await rejectCampaign(param(req, "campaignId"), userId(req), body);
  await auditCampaign(req, AuditAction.CAMPAIGN_REJECTED, data, CAMPAIGN_REJECT_REASONS[body.reason]);
  sendResponse(res, HttpStatus.OK, { message: "Campaign rejected; the owner can fix it and resubmit", data });
});

export const markCampaignPaidController = asyncHandler(async (req, res) => {
  const body = req.body as MarkCampaignPaidBody;
  const data = await markCampaignPaid(param(req, "campaignId"), userId(req), body);
  await auditCampaign(req, AuditAction.CAMPAIGN_MARKED_PAID, data, `INR ${data.price.totalAmount} by ${body.method}`);
  sendResponse(res, HttpStatus.OK, { message: "Payment recorded; campaign scheduled", data });
});

export const cancelCampaignController = asyncHandler(async (req, res) => {
  const body = req.body as CancelCampaignBody;
  const data = await cancelCampaignByStaff(param(req, "campaignId"), body.reason);
  await auditCampaign(req, AuditAction.CAMPAIGN_CANCELLED, data.campaign, body.reason);
  sendResponse(res, HttpStatus.OK, { message: "Campaign cancelled", data });
});

// ---- Super admin: tenant health ----

export const listTenantHealthController = asyncHandler(async (req, res) => {
  const result = await listTenantHealth(req.query as unknown as TenantHealthQuery);
  sendResponse(res, HttpStatus.OK, { message: "Tenant health fetched", data: result.items, meta: { ...result.meta } });
});

export const exportTenantHealthController = asyncHandler(async (req, res) => {
  sendCsv(res, "tenant-messaging-health", await exportTenantHealthCsv(req.query as unknown as TenantHealthQuery));
});

export const getTenantHealthController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Tenant messaging health fetched",
    data: await getTenantHealth(param(req, "adminId"), req.query as unknown as TenantHealthDetailQuery),
  });
});

export const updateTenantMessagingController = asyncHandler(async (req, res) => {
  const adminId = param(req, "adminId");
  const body = req.body as UpdateTenantMessagingBody;
  const { health, changes } = await updateTenantMessaging(adminId, userId(req), body);

  if (Object.keys(changes).length) {
    await auditTenantAction(getAuditContext(req), AuditAction.TENANT_MARKETING_UPDATED, adminId, {
      summary:
        body.marketingStatus === "PAUSED"
          ? `Marketing paused: ${body.reason}`
          : body.marketingStatus === "ACTIVE"
            ? "Marketing resumed"
            : `Changed ${Object.keys(changes).join(", ")}`,
      changes,
    });
  }

  sendResponse(res, HttpStatus.OK, { message: "Tenant marketing settings updated", data: health });
});

export const messageOwnerController = asyncHandler(async (req, res) => {
  const adminId = param(req, "adminId");
  const data = await messageTenantOwner(adminId, req.body as MessageOwnerBody);
  await auditTenantAction(getAuditContext(req), AuditAction.TENANT_OWNER_MESSAGED, adminId, { summary: data.subject });
  sendResponse(res, HttpStatus.CREATED, { message: "Message sent to the owner", data });
});

// ---- Super admin: costs ----

export const costsController = asyncHandler(async (req, res) => {
  const result = await getCosts(req.query as unknown as CostsQuery);
  sendResponse(res, HttpStatus.OK, { message: "Message costs fetched", data: result.items, meta: { ...result.meta } });
});

export const exportCostsController = asyncHandler(async (req, res) => {
  sendCsv(res, "message-costs", await exportCostsCsv(req.query as unknown as CostsQuery));
});
