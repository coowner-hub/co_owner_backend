
import ApiError from "./api-error.js";

class UnauthorizedError extends ApiError {
  constructor(message = "Unauthorized access") {
    super({
      statusCode: 401,
      message,
    });
  }
}

export default UnauthorizedError;
