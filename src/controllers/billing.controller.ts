import type { Request } from "express";

import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import ApiError from "../utils/errors/api-error.js";
import {
  auditBranchAction,
  auditPaymentAction,
  getAuditContext,
  recordAudit,
} from "../services/audit-log.service.js";
import {
  exportPaymentsCsv,
  getBillingSummary,
  getInvoice,
  getInvoicePdf,
  getPayment,
  getSettings,
  issueInvoice,
  listDues,
  listInvoices,
  listPayments,
  listReminders,
  refundPayment,
  remindBranch,
  updateSettings,
} from "../services/billing.service.js";
import type {
  BillingPaymentExportQuery,
  BillingPaymentListQuery,
  DuesQuery,
  InvoiceListQuery,
  RefundPaymentBody,
  ReminderListQuery,
  UpdateBillingSettingsBody,
} from "../schemas/billing.schema.js";

const param = (req: Request, name: string) => (req.params as Record<string, string>)[name]!;

const actorId = (req: Request) => {
  if (!req.user) throw new UnauthorizedError("Authentication required");
  return req.user.id;
};

// ---- Settings ----

export const getBillingSettingsController = asyncHandler(async (_req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Billing settings fetched", data: await getSettings() });
});

export const updateBillingSettingsController = asyncHandler(async (req, res) => {
  const { settings, changes } = await updateSettings(req.body as UpdateBillingSettingsBody);

  if (Object.keys(changes).length > 0) {
    await recordAudit(getAuditContext(req), {
      action: AuditAction.BILLING_SETTINGS_UPDATED,
      entity: AuditEntity.BILLING_SETTINGS,
      entityId: "1",
      targetLabel: "Billing settings",
      summary: `Changed ${Object.keys(changes).join(", ")}`,
      changes,
    });
  }

  sendResponse(res, HttpStatus.OK, { message: "Billing settings updated", data: settings });
});

// ---- Summary and dues ----

export const billingSummaryController = asyncHandler(async (_req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Billing summary fetched", data: await getBillingSummary() });
});

export const listDuesController = asyncHandler(async (req, res) => {
  const { items, meta } = await listDues(req.query as unknown as DuesQuery);
  sendResponse(res, HttpStatus.OK, { message: "Dues fetched", data: items, meta: { ...meta } });
});

// ---- Payments ----

export const listBillingPaymentsController = asyncHandler(async (req, res) => {
  const { items, meta } = await listPayments(req.query as unknown as BillingPaymentListQuery);
  sendResponse(res, HttpStatus.OK, { message: "Payments fetched", data: items, meta: { ...meta } });
});

export const exportBillingPaymentsController = asyncHandler(async (req, res) => {
  const query = req.query as unknown as BillingPaymentExportQuery;
  const { csv, rowCount } = await exportPaymentsCsv(query);

  await recordAudit(getAuditContext(req), {
    action: AuditAction.PAYMENTS_EXPORTED,
    entity: AuditEntity.SUBSCRIPTION_PAYMENT,
    targetLabel: "Payment list",
    summary: `${rowCount} payment(s) exported`,
    metadata: { filters: query },
  });

  const fileName = `payments-${new Date().toISOString().slice(0, 10)}.csv`;

  res
    .status(HttpStatus.OK)
    .setHeader("Content-Type", "text/csv; charset=utf-8")
    .setHeader("Content-Disposition", `attachment; filename="${fileName}"`)
    .send(csv);
});

export const getBillingPaymentController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Payment fetched", data: await getPayment(param(req, "paymentId")) });
});

export const refundPaymentController = asyncHandler(async (req, res) => {
  const body = req.body as RefundPaymentBody;
  const paymentId = param(req, "paymentId");
  const result = await refundPayment(paymentId, body, actorId(req));

  await auditPaymentAction(getAuditContext(req), AuditAction.PAYMENT_REFUNDED, paymentId, {
    summary: `Refunded ${result.refund.amount.toFixed(2)}${result.fullyRefunded ? " (full)" : ""}`,
    metadata: {
      refundId: result.refund.id,
      amount: result.refund.amount.toFixed(2),
      method: body.method,
      referenceNo: body.referenceNo ?? null,
      reason: body.reason,
      fullyRefunded: result.fullyRefunded,
      cancelledSubscriptionId: result.cancelledSubscriptionId,
    },
  });

  sendResponse(res, HttpStatus.CREATED, {
    message: result.cancelledSubscriptionId
      ? "Refund recorded. The subscription it paid for has been cancelled"
      : "Refund recorded",
    data: result,
  });
});

export const issueInvoiceController = asyncHandler(async (req, res) => {
  const paymentId = param(req, "paymentId");
  const invoice = await issueInvoice(paymentId);

  await auditPaymentAction(getAuditContext(req), AuditAction.INVOICE_ISSUED, paymentId, {
    summary: `Invoice ${invoice.invoiceNumber}`,
    metadata: { invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber },
  });

  sendResponse(res, HttpStatus.CREATED, { message: "Invoice issued", data: invoice });
});

// ---- Invoices ----

export const listInvoicesController = asyncHandler(async (req, res) => {
  const { items, meta } = await listInvoices(req.query as unknown as InvoiceListQuery);
  sendResponse(res, HttpStatus.OK, { message: "Invoices fetched", data: items, meta: { ...meta } });
});

export const getInvoiceController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Invoice fetched", data: await getInvoice(param(req, "invoiceId")) });
});

export const invoicePdfController = asyncHandler(async (req, res) => {
  const { pdf, fileName } = await getInvoicePdf(param(req, "invoiceId"));
  const disposition = req.query.download === "false" ? "inline" : "attachment";

  res
    .status(HttpStatus.OK)
    .setHeader("Content-Type", "application/pdf")
    .setHeader("Content-Disposition", `${disposition}; filename="${fileName}"`)
    .setHeader("Content-Length", pdf.length.toString())
    .send(pdf);
});

// ---- Reminders ----

export const listRemindersController = asyncHandler(async (req, res) => {
  const { items, meta } = await listReminders(req.query as unknown as ReminderListQuery);
  sendResponse(res, HttpStatus.OK, { message: "Reminders fetched", data: items, meta: { ...meta } });
});

export const remindBranchController = asyncHandler(async (req, res) => {
  const branchId = param(req, "branchId");
  const { reminder } = await remindBranch(branchId, actorId(req));

  await auditBranchAction(getAuditContext(req), AuditAction.BILLING_REMINDER_SENT, branchId, {
    summary: `${reminder.kind.replace(/_/g, " ").toLowerCase()} reminder by e-mail: ${reminder.status.toLowerCase()}`,
    metadata: { reminderId: reminder.id, kind: reminder.kind, status: reminder.status, channel: reminder.channel },
  });

  // The attempt is logged (reminder history) and audited; tell the caller it failed.
  if (reminder.status === "FAILED") {
    throw new ApiError({
      statusCode: HttpStatus.BAD_GATEWAY,
      message: "The reminder e-mail could not be sent. Check the mail settings and try again",
      errors: { reminderId: reminder.id },
    });
  }

  sendResponse(res, HttpStatus.CREATED, { message: `Reminder sent to ${reminder.recipient}`, data: reminder });
});
