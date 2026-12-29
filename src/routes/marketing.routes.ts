import { Router } from "express";

import { authenticate, requirePasswordChangeComplete } from "../middlewares/auth.middleware.js";
import { authorizeRoles } from "../middlewares/authorize-roles.middleware.js";
import validate from "../middlewares/validate.middleware.js";
import {
  campaignIdParamSchema,
  createCampaignSchema,
  customerConsentSchema,
  customerIdParamSchema,
  estimateCampaignSchema,
  payCampaignSchema,
  tenantCampaignListQuerySchema,
  tenantCancelCampaignSchema,
  updateCampaignSchema,
} from "../schemas/campaign.schema.js";
import {
  cancelTenantCampaignController,
  createTenantCampaignController,
  customerConsentController,
  estimateCampaignController,
  getTenantCampaignController,
  listTenantCampaignsController,
  payTenantCampaignController,
  submitTenantCampaignController,
  tenantMarketingController,
  updateTenantCampaignController,
} from "../controllers/campaign.controller.js";

// ---- /api/v1/marketing: WhatsApp campaigns in the tenant app ----
// Business owners only: campaigns cost money and go to all branches' customers.

const router = Router();
router.use(authenticate, requirePasswordChangeComplete, authorizeRoles("ADMIN"));

const campaignParams = { params: campaignIdParamSchema };

router.get("/settings", tenantMarketingController);
router.post("/campaigns/estimate", validate({ body: estimateCampaignSchema }), estimateCampaignController);
router.get("/campaigns", validate({ query: tenantCampaignListQuerySchema }), listTenantCampaignsController);
router.post("/campaigns", validate({ body: createCampaignSchema }), createTenantCampaignController);
router.get("/campaigns/:campaignId", validate(campaignParams), getTenantCampaignController);
router.patch("/campaigns/:campaignId", validate({ ...campaignParams, body: updateCampaignSchema }), updateTenantCampaignController);
router.post("/campaigns/:campaignId/submit", validate(campaignParams), submitTenantCampaignController);
router.post("/campaigns/:campaignId/pay", validate({ ...campaignParams, body: payCampaignSchema }), payTenantCampaignController);
router.post("/campaigns/:campaignId/cancel", validate({ ...campaignParams, body: tenantCancelCampaignSchema }), cancelTenantCampaignController);
router.patch(
  "/customers/:customerId/consent",
  validate({ params: customerIdParamSchema, body: customerConsentSchema }),
  customerConsentController
);

export default router;
