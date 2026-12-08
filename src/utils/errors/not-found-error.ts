
import ApiError from "./api-error";

class NotFoundError extends ApiError {
  constructor(message = "Resource not found") {
    super({
      statusCode: 404,
      message,
    });
  }
}

export default NotFoundError;
