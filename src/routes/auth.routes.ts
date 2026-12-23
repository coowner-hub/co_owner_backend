
import { Router } from "express";
import {
  changePasswordController,
  forgotPasswordController,
  getActiveSessionsController,
  logoutAllDevicesController,
  logoutController,
  meController,
  refreshController,
  resetPasswordController,
  revokeDeviceSessionController,
  superAdminLoginController,
  tenantLoginController,
} from "../controllers/auth.controller.js";
import { loginRateLimit, passwordResetRateLimit } from "../middlewares/rate-limit.middleware.js";
import validate from "../middlewares/validate.middleware.js";
import { changePasswordSchema, forgotPasswordSchema, resetPasswordSchema, sessionRemoveSchema, superAdminLoginSchema } from "../schemas/auth.schema.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { authorizeRoles } from "../middlewares/authorize-roles.middleware.js";
import { UserRole } from "../constants/roles.js";

const authRouter = Router();

authRouter.post(
  "/super-admin/login",
  loginRateLimit,
  validate({body : superAdminLoginSchema}),
  superAdminLoginController
);

// Tenant side: business owners (ADMIN), branch managers and employees.
authRouter.post(
  "/login",
  loginRateLimit,
  validate({ body: superAdminLoginSchema }),
  tenantLoginController
);

authRouter.post(
  "/change-password",
  authenticate,
  // authorizeRoles(UserRole.SUPER_ADMIN),
  validate({ body: changePasswordSchema }),
  changePasswordController
);

authRouter.post("/refresh",refreshController);
authRouter.get(
  "/me",authenticate,
  // authorizeRoles(UserRole.SUPER_ADMIN),
  meController);

authRouter.post(
  "/forgot-password",
  passwordResetRateLimit,
  validate({ body: forgotPasswordSchema }),
  forgotPasswordController
);

authRouter.post(
  "/reset-password",
  validate({ body: resetPasswordSchema }),
  resetPasswordController
);


authRouter.post(
  "/logout",
  authenticate,
  logoutController
);

authRouter.post(
  "/logout-all",
  authenticate,
  logoutAllDevicesController
);


authRouter.get(
  "/sessions",
  authenticate,
  getActiveSessionsController
);

authRouter.delete(
  "/sessions/:sessionId",
  validate({params : sessionRemoveSchema}),
  authenticate,
  revokeDeviceSessionController
);


// router.get(
//   "/dashboard",
//   authenticate,
//   requirePasswordChangeComplete,
//   dashboardController
// );

export default authRouter;
