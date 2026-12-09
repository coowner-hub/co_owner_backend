
import HttpStatus from "../../constants/http-status.js";
import ApiError from "./api-error.js";

class ValidationError extends ApiError {
  constructor(
    message = "Validation failed",
    errors: unknown = null
  ) {
    super({
      statusCode: HttpStatus.BAD_REQUEST,
      message,
      errors,
    });
  }
}

export default ValidationError;
