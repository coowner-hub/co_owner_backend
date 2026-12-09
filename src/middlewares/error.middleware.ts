
import { Request, Response, NextFunction } from "express";

import ApiError from "../utils/errors/api-error.js";
import logger from "../config/logger.js";

const errorMiddleware = (
  err: Error,
  req: Request,
  res: Response,
  next: NextFunction
): void => {

  // Default error values
  let statusCode = 500;
  let message = "Internal Server Error";
  let errors: unknown = null;

  // Check whether this is our custom ApiError
  if (err instanceof ApiError) {
    statusCode = err.statusCode;
    message = err.message;
    errors = err.errors;
  }

  // Log the error for debugging
  logger.error(
    {
      err,
      method: req.method,
      url: req.originalUrl,
    },
    "Request error"
  );

  // Send response
  res.status(statusCode).json({
    success: false,
    message,
    errors,
    ...(process.env.NODE_ENV === "development" && {
      stack: err.stack,
    }),
  });
};

export default errorMiddleware;
