
import HttpStatus from "../../constants/http-status.js";
import ApiError from "./api-error.js";

class BadRequestError extends ApiError {
  constructor(message = "Bad request") {
    super({
      statusCode: HttpStatus.BAD_REQUEST,
      message,
    });
  }
}

export default BadRequestError;
