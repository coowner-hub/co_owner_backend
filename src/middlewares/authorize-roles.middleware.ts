import type { RequestHandler } from "express";
// import { UserRole } from "../constants/roles.js";
import type { Role } from "../../generated/prisma/client.js"; 
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import ForbiddenError from "../utils/errors/forbidden-error.js";

export const authorizeRoles = (
  ...allowedRoles: Role[]
): RequestHandler => {
  return (req, res, next) => {
    if (!req.user) {
      return next(new UnauthorizedError("Authentication required"));
    }

    const hasPermission = allowedRoles.some(
      (role) => role === String(req.user!.role)
    );

    if (!hasPermission) {
      return next(
        new ForbiddenError("You are not authorized to perform this action")
      );
    }

    next();
  };
};