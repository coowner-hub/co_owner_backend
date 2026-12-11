import asyncHandler from "../utils/async-handler.js";
import  sendResponse  from "../utils/api-response.js";
import { getBusinessTypes } from "../services/business-type.service.js";
import HttpStatus from "../constants/http-status.js";

export const getBusinessTypesController = asyncHandler(async (_req, res) => {
  const businessTypes = await getBusinessTypes();

  sendResponse(res, HttpStatus.OK, {
    message: "Business types fetched successfully",
    data: businessTypes,
  });
});