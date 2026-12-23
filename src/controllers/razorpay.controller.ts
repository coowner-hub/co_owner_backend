import type { Request } from "express";

import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction } from "../constants/audit-actions.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import { auditBranchAction, auditPaymentAction, getAuditContext } from "../services/audit-log.service.js";
import {
  cancelAutopay,
  createPaymentLinkForPayment,
  getBranchAutopay,
  listAutopay,
  setUpAutopay,
} from "../services/razorpay-billing.service.js";
import type { AutopayListQuery, CancelAutopayBody, PaymentLinkBody, SetUpAutopayBody } from "../schemas/razorpay.schema.js";

const param = (req: Request, name: string) => (req.params as Record<string, string>)[name]!;

const actorId = (req: Request) => {
  if (!req.user) throw new UnauthorizedError("Authentication required");
  return req.user.id;
};

export const createPaymentLinkController = asyncHandler(async (req, res) => {
  const paymentId = param(req, "paymentId");
  const { notify } = req.body as PaymentLinkBody;
  const result = await createPaymentLinkForPayment(paymentId, notify);

  if (!result.reused) {
    await auditPaymentAction(getAuditContext(req), AuditAction.PAYMENT_LINK_CREATED, paymentId, {
      metadata: { linkId: result.linkId, notify },
    });
  }

  sendResponse(res, result.reused ? HttpStatus.OK : HttpStatus.CREATED, {
    message: result.reused ? "This payment already has a link" : "Payment link created",
    data: { paymentId, linkId: result.linkId, url: result.url, reused: result.reused, notified: !result.reused && notify },
  });
});

export const listAutopayController = asyncHandler(async (req, res) => {
  const { items, meta } = await listAutopay(req.query as unknown as AutopayListQuery);
  sendResponse(res, HttpStatus.OK, { message: "Autopay mandates fetched", data: items, meta: { ...meta } });
});

export const getBranchAutopayController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Branch autopay fetched", data: await getBranchAutopay(param(req, "branchId")) });
});

export const setUpAutopayController = asyncHandler(async (req, res) => {
  const branchId = param(req, "branchId");
  const { mandate } = await setUpAutopay(branchId, req.body as SetUpAutopayBody, actorId(req));

  await auditBranchAction(getAuditContext(req), AuditAction.AUTOPAY_SET_UP, branchId, {
    summary: `${mandate.plan.name ?? "Plan"} ${mandate.billingCycle.toLowerCase()}, ${mandate.currency} ${mandate.amount.toString()} per cycle`,
    metadata: { mandateId: mandate.id, gatewaySubscriptionId: mandate.gatewaySubscriptionId },
  });

  sendResponse(res, HttpStatus.CREATED, {
    message: "Autopay created. Share the authorisation link with the tenant",
    data: mandate,
  });
});

export const cancelAutopayController = asyncHandler(async (req, res) => {
  const branchId = param(req, "branchId");
  const { reason } = req.body as CancelAutopayBody;
  const { mandate } = await cancelAutopay(branchId, reason);

  await auditBranchAction(getAuditContext(req), AuditAction.AUTOPAY_CANCELLED, branchId, {
    summary: reason,
    metadata: { mandateId: mandate.id },
  });

  sendResponse(res, HttpStatus.OK, { message: "Autopay cancelled", data: mandate });
});

