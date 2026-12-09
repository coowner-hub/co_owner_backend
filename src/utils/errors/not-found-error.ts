
import ApiError from "./api-error.js";

class NotFoundError extends ApiError {
  constructor(message = "Resource not found") {
    super({
      statusCode: 404,
      message,
    });
  }
}

export default NotFoundError;
