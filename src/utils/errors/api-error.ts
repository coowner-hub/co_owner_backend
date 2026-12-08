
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
    statusCode = 500,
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
