
import type { RequestHandler } from "express";

import asyncHandler from "../utils/async-handler.js";
import  sendResponse  from "../utils/api-response.js";
// import { getPendingPayments } from "../services/payment.service.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import { rejectPaymentSchema, verifyPaymentSchema } from "../schemas/payment.schema.js";

import {
  getPendingPayments,
  verifyPayment,
  rejectPayment,
} from "../services/payment.service.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import { AuditAction } from "../constants/audit-actions.js";
import { auditPaymentAction, getAuditContext } from "../services/audit-log.service.js";
import { cancelPaymentLinkFor } from "../services/razorpay-billing.service.js";
import { findPaymentGatewayLink } from "../repositories/payment.repository.js";

export const getPendingPaymentsController: RequestHandler = asyncHandler(
  async (_req, res) => {
    const result = await getPendingPayments();

    sendResponse(res, 200, {
      message: "Pending payments fetched successfully",
      data: result,
    });
  }
);

export const verifyPaymentController: RequestHandler = asyncHandler(
  async (req, res) => {
    if (!req.user) {
      throw new UnauthorizedError("Authentication required");
    }

    const body = req.body as typeof verifyPaymentSchema._output;

    const paymentId = req.params.paymentId;

    if (typeof paymentId !== "string") {
    throw new BadRequestError("Invalid payment ID");
    }

    const result = await verifyPayment(
      paymentId,
      req.user.id,
      body.verificationNotes
    );

    await auditPaymentAction(getAuditContext(req), AuditAction.PAYMENT_VERIFIED, paymentId);

    sendResponse(res, 200, {
      message: "Payment verified and subscription activated successfully",
      data: result,
    });
  }
);

export const rejectPaymentController: RequestHandler = asyncHandler(
  async (req, res) => {
    if (!req.user) {
      throw new UnauthorizedError("Authentication required");
    }

    const body = req.body ;

    const paymentId = req.params.paymentId;

    if (typeof paymentId !== "string") {
    throw new BadRequestError("Invalid payment ID");
    }

    const result = await rejectPayment(
      paymentId,
      req.user.id,
      body.verificationNotes
    );

    await auditPaymentAction(getAuditContext(req), AuditAction.PAYMENT_REJECTED, paymentId, {
      metadata: { notes: body.verificationNotes },
    });

    // A Razorpay payment link for this payment must stop accepting money.
    const linked = await findPaymentGatewayLink(paymentId);
    if (linked) await cancelPaymentLinkFor(linked);

    sendResponse(res, 200, {
      message: "Payment rejected successfully",
      data: result,
    });
  }
);
