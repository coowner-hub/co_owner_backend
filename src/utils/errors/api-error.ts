import HttpStatus from "../../constants/http-status.js";

export interface ApiErrorOptions {
  statusCode?: number;
  message?: string;
  errors?: unknown;
  isOperational?: boolean;
}

class ApiError extends Error {
  public statusCode: number;
  public success: boolean;
  public errors: unknown;
  public isOperational: boolean;

  constructor({
    statusCode = HttpStatus.INTERNAL_SERVER_ERROR,
    message = "Internal Server Error",
    errors = null,
    isOperational = true,
  }: ApiErrorOptions = {}) {
    super(message);

    this.statusCode = statusCode;
    this.success = false;
    this.errors = errors;
    this.isOperational = isOperational;

    this.name = new.target.name;

    Error.captureStackTrace(this, new.target);
  }
}

export default ApiError;
