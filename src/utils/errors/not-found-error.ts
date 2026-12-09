
import HttpStatus from "../../constants/http-status.js";
import ApiError from "./api-error.js";

class NotFoundError extends ApiError {
  constructor(message = "Resource not found") {
    super({
      statusCode: HttpStatus.NOT_FOUND,
      message,
    });
  }
}

export default NotFoundError;
