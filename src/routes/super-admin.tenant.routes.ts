import { Router } from "express";

import {
  authenticate,
  requirePasswordChangeComplete,
} from "../middlewares/auth.middleware.js";
import { requirePermission } from "../middlewares/require-permission.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";
import validate from "../middlewares/validate.middleware.js";
import { createAdminSchema, updateAdminSchema } from "../schemas/super-admin.admin.schema.js";
import { createBranchSchema, updateBranchSchema } from "../schemas/super-admin.branch.schema.js";
import {
  branchStatusSchema,
  cancelSubscriptionSchema,
  changePlanSchema,
  extendTrialSchema,
  planQuoteQuerySchema,
  renewSubscriptionSchema,
  resetTenantPasswordSchema,
  tenantBranchIdParamSchema,
  tenantExportQuerySchema,
  tenantIdParamSchema,
  tenantListQuerySchema,
  tenantNoteSchema,
  tenantPageQuerySchema,
  tenantCitiesQuerySchema,
  tenantPaymentsQuerySchema,
  tenantStatusSchema,
} from "../schemas/super-admin.tenant.schema.js";
import {
  activateTenantBranchController,
  activateTenantController,
  addTenantNoteController,
  cancelScheduledChangeController,
  cancelSubscriptionController,
  changePlanController,
  createTenantBranchController,
  createTenantController,
  exportTenantsController,
  extendTrialController,
  getTenantBranchController,
  getTenantController,
  listTenantBranchesController,
  listTenantNotesController,
  listTenantsController,
  quotePlanChangeController,
  renewSubscriptionController,
  resetTenantPasswordController,
  resumeSubscriptionController,
  suspendTenantBranchController,
  suspendTenantController,
  tenantActivityController,
  tenantCitiesController,
  tenantPaymentsController,
  tenantSummaryController,
  updateTenantBranchController,
  updateTenantController,
} from "../controllers/super-admin.tenant.controller.js";
import {
  deleteTenantController,
  endImpersonationController,
  exportTenantDataController,
  impersonateTenantController,
  listImpersonationsController,
} from "../controllers/tenant-danger.controller.js";
import { deleteTenantSchema, impersonateSchema, impersonationIdParamSchema } from "../schemas/tenant-danger.schema.js";

const { TENANTS, BILLING } = PermissionArea;
const { VIEW, EDIT, FULL } = PermissionLevel;

const tenantsView = requirePermission(TENANTS, VIEW);
const tenantsEdit = requirePermission(TENANTS, EDIT);
const tenantsFull = requirePermission(TENANTS, FULL);
const billingView = requirePermission(BILLING, VIEW);
const billingEdit = requirePermission(BILLING, EDIT);
const billingFull = requirePermission(BILLING, FULL);

const tenantParams = { params: tenantIdParamSchema };
const branchParams = { params: tenantBranchIdParamSchema };

// Mounted at /api/v1/super-admin/tenants.
// Fixed paths (/summary, /export, /branches/...) are registered before
// "/:adminId" so they are never read as a tenant ID.
const router = Router();

router.use(authenticate, requirePasswordChangeComplete);

// ---- Tenant list ----
router.get("/", tenantsView, validate({ query: tenantListQuerySchema }), listTenantsController);
router.get("/summary", tenantsView, tenantSummaryController);
router.get("/cities", tenantsView, validate({ query: tenantCitiesQuerySchema }), tenantCitiesController);
router.get("/export", tenantsView, validate({ query: tenantExportQuerySchema }), exportTenantsController);
router.post("/", tenantsEdit, validate({ body: createAdminSchema }), createTenantController);

// ---- Branches (by branch ID) ----
router.get("/branches/:branchId", tenantsView, validate(branchParams), getTenantBranchController);
router.patch(
  "/branches/:branchId",
  tenantsEdit,
  validate({ ...branchParams, body: updateBranchSchema }),
  updateTenantBranchController
);
router.patch(
  "/branches/:branchId/suspend",
  tenantsFull,
  validate({ ...branchParams, body: branchStatusSchema }),
  suspendTenantBranchController
);
router.patch(
  "/branches/:branchId/activate",
  tenantsFull,
  validate({ ...branchParams, body: branchStatusSchema }),
  activateTenantBranchController
);

// ---- Branch subscription ----
router.get(
  "/branches/:branchId/subscription/quote",
  billingView,
  validate({ ...branchParams, query: planQuoteQuerySchema }),
  quotePlanChangeController
);
router.post(
  "/branches/:branchId/subscription/change",
  billingEdit,
  validate({ ...branchParams, body: changePlanSchema }),
  changePlanController
);
router.delete(
  "/branches/:branchId/subscription/scheduled-change",
  billingEdit,
  validate(branchParams),
  cancelScheduledChangeController
);
router.post(
  "/branches/:branchId/subscription/renew",
  billingEdit,
  validate({ ...branchParams, body: renewSubscriptionSchema }),
  renewSubscriptionController
);
router.post(
  "/branches/:branchId/subscription/extend-trial",
  billingEdit,
  validate({ ...branchParams, body: extendTrialSchema }),
  extendTrialController
);
router.post(
  "/branches/:branchId/subscription/cancel",
  billingFull,
  validate({ ...branchParams, body: cancelSubscriptionSchema }),
  cancelSubscriptionController
);
router.post(
  "/branches/:branchId/subscription/resume",
  billingEdit,
  validate(branchParams),
  resumeSubscriptionController
);

// ---- View as tenant: ending a session (by session ID) ----
router.post(
  "/impersonations/:impersonationId/end",
  tenantsEdit,
  validate({ params: impersonationIdParamSchema }),
  endImpersonationController
);

// ---- One tenant ----
router.get("/:adminId", tenantsView, validate(tenantParams), getTenantController);
router.patch(
  "/:adminId",
  tenantsEdit,
  validate({ ...tenantParams, body: updateAdminSchema }),
  updateTenantController
);
router.patch(
  "/:adminId/suspend",
  tenantsFull,
  validate({ ...tenantParams, body: tenantStatusSchema }),
  suspendTenantController
);
router.patch(
  "/:adminId/activate",
  tenantsFull,
  validate({ ...tenantParams, body: tenantStatusSchema }),
  activateTenantController
);
router.post(
  "/:adminId/reset-password",
  tenantsFull,
  validate({ ...tenantParams, body: resetTenantPasswordSchema }),
  resetTenantPasswordController
);
router.get(
  "/:adminId/payments",
  tenantsView,
  validate({ ...tenantParams, query: tenantPaymentsQuerySchema }),
  tenantPaymentsController
);
router.get(
  "/:adminId/activity",
  tenantsView,
  validate({ ...tenantParams, query: tenantPageQuerySchema }),
  tenantActivityController
);
router.get(
  "/:adminId/notes",
  tenantsView,
  validate({ ...tenantParams, query: tenantPageQuerySchema }),
  listTenantNotesController
);
router.post(
  "/:adminId/notes",
  tenantsEdit,
  validate({ ...tenantParams, body: tenantNoteSchema }),
  addTenantNoteController
);
router.get("/:adminId/branches", tenantsView, validate(tenantParams), listTenantBranchesController);

// ---- Danger zone ----
router.post(
  "/:adminId/impersonate",
  tenantsFull,
  validate({ ...tenantParams, body: impersonateSchema }),
  impersonateTenantController
);
router.get("/:adminId/impersonations", tenantsView, validate(tenantParams), listImpersonationsController);
router.get("/:adminId/export-data", tenantsFull, validate(tenantParams), exportTenantDataController);
router.delete(
  "/:adminId",
  tenantsFull,
  validate({ ...tenantParams, body: deleteTenantSchema }),
  deleteTenantController
);
router.post(
  "/:adminId/branches",
  tenantsEdit,
  validate({ ...tenantParams, body: createBranchSchema }),
  createTenantBranchController
);

export default router;
