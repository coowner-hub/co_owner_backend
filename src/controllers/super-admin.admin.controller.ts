
import type { RequestHandler } from "express";

import { createAdmin } from "../services/super-admin.admin.service.js";
import type { CreateAdminBody } from "../schemas/super-admin.admin.schema.js";

import asyncHandler from "../utils/async-handler.js";
import  sendResponse  from "../utils/api-response.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import HttpStatus from "../constants/http-status.js";

export const createAdminController: RequestHandler = asyncHandler(
  async (req, res) => {
    if (!req.user) {
      throw new UnauthorizedError("Authentication required");
    }

    const result = await createAdmin(
      req.body as CreateAdminBody,
      req.user.id
    );

    sendResponse(res, HttpStatus.CREATED, {
      message: "Admin and first branch created successfully",
      data: result,
    });
  }
);
