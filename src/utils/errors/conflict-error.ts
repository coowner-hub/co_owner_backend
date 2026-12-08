
import ApiError from "./api-error";

class ConflictError extends ApiError {
  constructor(message = "Resource already exists") {
    super({
      statusCode: 409,
      message,
    });
  }
}

export default ConflictError;
