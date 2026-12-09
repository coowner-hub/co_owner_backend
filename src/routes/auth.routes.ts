
import { Router } from "express";
import {
  changePasswordController,
  meController,
  refreshController,
  superAdminLoginController,
} from "../controllers/auth.controller.js";
import validate from "../middlewares/validate.middleware.js";
import { changePasswordSchema, superAdminLoginSchema } from "../schemas/auth.schema.js";
import { authenticate } from "../middlewares/auth.middleware.js";

const authRouter = Router();

authRouter.post(
  "/super-admin/login",
  validate({body : superAdminLoginSchema}),
  superAdminLoginController
);

authRouter.post(
  "/change-password",
  authenticate,
  validate({ body: changePasswordSchema }),
  changePasswordController
);

authRouter.post("/refresh",refreshController);
authRouter.get("/me",authenticate,meController);


// router.get(
//   "/dashboard",
//   authenticate,
//   requirePasswordChangeComplete,
//   dashboardController
// );

export default authRouter;
