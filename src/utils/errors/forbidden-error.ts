
import HttpStatus from "../../constants/http-status.js";
import ApiError from "./api-error.js";

class ForbiddenError extends ApiError {
  constructor(message = "You do not have permission to perform this action") {
    super({
      statusCode: HttpStatus.FORBIDDEN,
      message,
    });
  }
}

export default ForbiddenError;
