
import HttpStatus from "../../constants/http-status.js";
import ApiError from "./api-error.js";

class UnauthorizedError extends ApiError {
  constructor(message = "Unauthorized access") {
    super({
      statusCode: HttpStatus.UNAUTHORIZED,
      message,
    });
  }
}

export default UnauthorizedError;
