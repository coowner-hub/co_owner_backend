
import { Response } from "express";
import HttpStatus from "../constants/http-status.js";

interface ApiResponseOptions<T> {
  message?: string;
  data?: T | null;
  meta?: Record<string, unknown>;
}

interface ApiResponseBody<T> {
  success: boolean;
  message: string;
  data: T | null;
  meta?: Record<string, unknown>;
}

class ApiResponse<T> implements ApiResponseBody<T> {
  public success: boolean;
  public message: string;
  public data: T | null;
  public meta?: Record<string, unknown>;

  constructor({
    message = "Request successful",
    data = null,
    meta,
  }: ApiResponseOptions<T> = {}) {
    this.success = true;
    this.message = message;
    this.data = data;
    this.meta = meta;
  }
}

const sendResponse = <T>(
  res: Response,
  statusCode = HttpStatus.OK,
  options: ApiResponseOptions<T> = {}
): Response<ApiResponseBody<T>> => {
  const response = new ApiResponse<T>(options);

  return res.status(statusCode).json(response);
};

export default sendResponse;
export { ApiResponse };
