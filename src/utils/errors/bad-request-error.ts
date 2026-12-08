
import ApiError from "./api-error";

class BadRequestError extends ApiError {
  constructor(message = "Bad request") {
    super({
      statusCode: 400,
      message,
    });
  }
}

export default BadRequestError;
