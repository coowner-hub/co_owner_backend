
import { Router } from "express";

import {
  authenticate,
  requirePasswordChangeComplete,
} from "../middlewares/auth.middleware.js";

import { authorizeRoles } from "../middlewares/authorize-roles.middleware.js";
import { UserRole } from "../constants/roles.js";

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
  authorizeRoles(UserRole.SUPER_ADMIN)
);

// Get pending payments
paymentRouter.get(
  "/pending",
  getPendingPaymentsController
);

// Verify payment
paymentRouter.patch(
  "/:paymentId/verify",
  validate({ params : paymentIdParamSchema,body: verifyPaymentSchema }),
  verifyPaymentController
);

// Reject payment
paymentRouter.patch(
  "/:paymentId/reject",
  validate({params : paymentIdParamSchema, body: rejectPaymentSchema }),
  rejectPaymentController
);

export default paymentRouter;
