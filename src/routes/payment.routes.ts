
import { Router } from "express";

import {
  authenticate,
  requirePasswordChangeComplete,
} from "../middlewares/auth.middleware.js";

import { requirePermission } from "../middlewares/require-permission.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";

import  validate from "../middlewares/validate.middleware.js";

import {
  verifyPaymentSchema,
  rejectPaymentSchema,
  paymentIdParamSchema,
} from "../schemas/payment.schema.js";

import {
  getPendingPaymentsController,
  verifyPaymentController,
  rejectPaymentController,
} from "../controllers/payment.controller.js";

const paymentRouter = Router();

paymentRouter.use(
  authenticate,
  requirePasswordChangeComplete,
  requirePermission(PermissionArea.BILLING, PermissionLevel.VIEW)
);

const canEdit = requirePermission(PermissionArea.BILLING, PermissionLevel.EDIT);

// Get pending payments
paymentRouter.get(
  "/pending",
  getPendingPaymentsController
);

// Verify payment
paymentRouter.patch(
  "/:paymentId/verify",
  canEdit,
  validate({ params : paymentIdParamSchema,body: verifyPaymentSchema }),
  verifyPaymentController
);

// Reject payment
paymentRouter.patch(
  "/:paymentId/reject",
  canEdit,
  validate({params : paymentIdParamSchema, body: rejectPaymentSchema }),
  rejectPaymentController
);

export default paymentRouter;
