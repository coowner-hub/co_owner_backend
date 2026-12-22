import { Router } from "express";

import { authenticate, requirePasswordChangeComplete } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../middlewares/require-permission.middleware.js";
import validate from "../middlewares/validate.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";
import {
  billingBranchIdParamSchema,
  billingPaymentExportQuerySchema,
  billingPaymentIdParamSchema,
  billingPaymentListQuerySchema,
  duesQuerySchema,
  invoiceIdParamSchema,
  invoiceListQuerySchema,
  refundPaymentSchema,
  reminderListQuerySchema,
  sendReminderSchema,
  updateBillingSettingsSchema,
} from "../schemas/billing.schema.js";
import {
  billingSummaryController,
  exportBillingPaymentsController,
  getBillingPaymentController,
  getBillingSettingsController,
  getInvoiceController,
  invoicePdfController,
  issueInvoiceController,
  listBillingPaymentsController,
  listDuesController,
  listInvoicesController,
  listRemindersController,
  refundPaymentController,
  remindBranchController,
  updateBillingSettingsController,
} from "../controllers/billing.controller.js";

// /api/v1/super-admin/billing - collections, invoices, refunds, reminders.
// The older /super-admin/payments routes (pending list, verify, reject) stay.
const billingRouter = Router();

billingRouter.use(
  authenticate,
  requirePasswordChangeComplete,
  requirePermission(PermissionArea.BILLING, PermissionLevel.VIEW)
);

const canEdit = requirePermission(PermissionArea.BILLING, PermissionLevel.EDIT);
const canManage = requirePermission(PermissionArea.BILLING, PermissionLevel.FULL);

billingRouter.get("/summary", billingSummaryController);
billingRouter.get("/dues", validate({ query: duesQuerySchema }), listDuesController);

billingRouter.get("/settings", getBillingSettingsController);
billingRouter.put("/settings", canManage, validate({ body: updateBillingSettingsSchema }), updateBillingSettingsController);

// Payments: fixed paths before /:paymentId
billingRouter.get("/payments", validate({ query: billingPaymentListQuerySchema }), listBillingPaymentsController);
billingRouter.get("/payments/export", validate({ query: billingPaymentExportQuerySchema }), exportBillingPaymentsController);
billingRouter.get("/payments/:paymentId", validate({ params: billingPaymentIdParamSchema }), getBillingPaymentController);
billingRouter.post(
  "/payments/:paymentId/refund",
  canManage,
  validate({ params: billingPaymentIdParamSchema, body: refundPaymentSchema }),
  refundPaymentController
);
billingRouter.post(
  "/payments/:paymentId/invoice",
  canEdit,
  validate({ params: billingPaymentIdParamSchema }),
  issueInvoiceController
);

billingRouter.get("/invoices", validate({ query: invoiceListQuerySchema }), listInvoicesController);
billingRouter.get("/invoices/:invoiceId", validate({ params: invoiceIdParamSchema }), getInvoiceController);
billingRouter.get("/invoices/:invoiceId/pdf", validate({ params: invoiceIdParamSchema }), invoicePdfController);

billingRouter.get("/reminders", validate({ query: reminderListQuerySchema }), listRemindersController);
billingRouter.post(
  "/branches/:branchId/remind",
  canEdit,
  validate({ params: billingBranchIdParamSchema, body: sendReminderSchema }),
  remindBranchController
);

export default billingRouter;
