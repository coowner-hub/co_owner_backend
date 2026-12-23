
import {
  Request,
  Response,
  NextFunction,
  RequestHandler,
} from "express";

import prisma from "../config/db.js";
import { verifyAccessToken } from "../utils/jwt.js";
import { UserRole } from "../constants/roles.js";
import ApiError from "../utils/errors/api-error.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import ForbiddenError from "../utils/errors/forbidden-error.js";
import { findUserForAuthentication, findValidRefreshSession, touchUserLastActive } from "../repositories/auth.repository.js";
import logger from "../config/logger.js";

// Update lastActiveAt at most once per minute per user.
const LAST_ACTIVE_UPDATE_INTERVAL_MS = 60 * 1000;

const READ_ONLY_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Authenticate user using access token
export const authenticate: RequestHandler = async (
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new UnauthorizedError("Access token is required");
    }

    const accessToken = authHeader.slice(7).trim();

    if (!accessToken) {
      throw new UnauthorizedError("Access token is required");
    }

    let decoded;

    try {
      decoded = verifyAccessToken(accessToken);
    } catch {
      throw new UnauthorizedError("Invalid or expired access token");
    }

    // Confirm that the user still exists and is active.
    // const user = await prisma.user.findFirst({
    //   where: {
    //     id: decoded.userId,
    //     deletedAt: null,
    //   },
    //   select: {
    //     id: true,
    //     email: true,
    //     role: true,
    //     status: true,
    //     mustChangePassword: true,
    //   },
    // });
    const user = await findUserForAuthentication(decoded.userId);

    if (!user) {
      throw new UnauthorizedError("Access token is required");
    }

    if (user.status !== "ACTIVE") {
      throw new ForbiddenError("Your account is not active");
    }

    // A manager or employee works for a tenant; a suspended tenant blocks its staff.
    const tenant = user.managedBranch?.admin ?? user.employeeProfile?.branch.admin ?? null;

    if (tenant && (tenant.status !== "ACTIVE" || tenant.deletedAt !== null)) {
      throw new ForbiddenError("Your business account is suspended. Contact the owner");
    }

    // Check the role against the roles defined in the application.
    const isValidRole = Object.values(UserRole).some(
    (role) => role === user.role
    );

    if (!isValidRole) {
    throw new ForbiddenError("Invalid user role");
    }

    // Check whether this login session is still valid.
    // const session = await prisma.refreshToken.findFirst({
    //   where: {
    //     id: decoded.sessionId,
    //     userId: user.id,
    //     revokedAt: null,
    //     expiresAt: {
    //       gt: new Date(),
    //     },
    //   },
    //   select: {
    //     id: true,
    //   },
    // });

    const session = await findValidRefreshSession(
        decoded.sessionId,
        user.id
    );

    if (!session) {
      throw new UnauthorizedError("Session expired or revoked. Please log in again");
    }

    if (
      !user.lastActiveAt ||
      Date.now() - user.lastActiveAt.getTime() > LAST_ACTIVE_UPDATE_INTERVAL_MS
    ) {
      // Not awaited: activity tracking must not slow down or fail the request.
      touchUserLastActive(user.id).catch((error: unknown) => {
        logger.warn({ err: error, userId: user.id }, "Failed to update lastActiveAt");
      });
    }

    // "View as tenant" sessions are read-only: staff can look, not change.
    const impersonatedBy = typeof decoded.impersonatorId === "string" ? decoded.impersonatorId : null;

    if (
      impersonatedBy &&
      !READ_ONLY_METHODS.has(req.method) &&
      !req.originalUrl.startsWith("/api/v1/auth/logout")
    ) {
      throw new ForbiddenError("View as tenant is read-only");
    }

    req.user = {
      id: user.id,
      email: user.email,
      role: user.role,
      platformRole: user.platformRole,
      sessionId: session.id,
      // An impersonation session is not blocked by the tenant's own pending password change.
      mustChangePassword: impersonatedBy ? false : user.mustChangePassword,
      impersonatedBy,
    };

    next();
  } catch (error) {
    next(error);
  }
};

// Prevent access to normal APIs until the password is changed.
export const requirePasswordChangeComplete: RequestHandler = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  if (!req.user) {
    next(
      new UnauthorizedError("Authentication required")
    );
    return;
  }

  if (req.user.mustChangePassword) {
    next(
      new ForbiddenError("You must change your password before accessing this resource")
    );
    return;
  }

  next();
};
