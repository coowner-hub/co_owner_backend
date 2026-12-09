
import ApiError from "./api-error.js";

class ForbiddenError extends ApiError {
  constructor(message = "You do not have permission to perform this action") {
    super({
      statusCode: 403,
      message,
    });
  }
}

export default ForbiddenError;
