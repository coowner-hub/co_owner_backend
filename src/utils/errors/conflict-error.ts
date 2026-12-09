
import ApiError from "./api-error.js";

class ConflictError extends ApiError {
  constructor(message = "Resource already exists") {
    super({
      statusCode: 409,
      message,
    });
  }
}

export default ConflictError;
