
import HttpStatus from "../../constants/http-status.js";
import ApiError from "./api-error.js";

class ConflictError extends ApiError {
  constructor(message = "Resource already exists") {
    super({
      statusCode: HttpStatus.CONFLICT,
      message,
    });
  }
}

export default ConflictError;
