import type { RequestHandler } from "express";

import {
  hasPermission,
  PermissionArea,
  PermissionLevel,
} from "../constants/permissions.js";
import { UserRole } from "../constants/roles.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import ForbiddenError from "../utils/errors/forbidden-error.js";

// Allow only platform staff whose role grants at least `level` on `area`.
// Use after `authenticate`. Replaces authorizeRoles(SUPER_ADMIN) on platform-admin routes.
export const requirePermission = (
  area: PermissionArea,
  level: PermissionLevel
): RequestHandler => {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new UnauthorizedError("Authentication required"));
    }

    if (
      req.user.role !== UserRole.SUPER_ADMIN ||
      !hasPermission(req.user.platformRole, area, level)
    ) {
      return next(
        new ForbiddenError("You are not authorized to perform this action")
      );
    }

    next();
  };
};
