import type { Request, Response } from "express";
import asyncHandler from "../utils/async-handler.js";
import  sendResponse  from "../utils/api-response.js";
import { getHealthStatus } from "../services/health.service.js";
import HttpStatus from "../constants/http-status.js";

export const healthController = asyncHandler(
  async (_req: Request, res: Response) => {
    const health = await getHealthStatus();

    const statusCode = health.status === "healthy" ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE;

    return sendResponse(res, statusCode, {
      message: "Health check completed",
      data: health,
    });
  }
);