
import ApiError from "./api-error";

class ValidationError extends ApiError {
  constructor(
    message = "Validation failed",
    errors: unknown = null
  ) {
    super({
      statusCode: 400,
      message,
      errors,
    });
  }
}

export default ValidationError;
