
import { Request, Response } from "express";
import envConfig from "../config/env.config.js";
import sendResponse from "../utils/api-response.js";
import asyncHandler from "../utils/async-handler.js";
import { changePassword, forgotPassword, getActiveSessions, logoutAllDevices, logoutAuthSession, refreshAuthSession, resetPassword, revokeDeviceSession, superAdminLogin, tenantLogin } from "../services/auth.service.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import HttpStatus from "../constants/http-status.js";
import ValidationError from "../utils/errors/validation-error.js";
import { getPermissions } from "../constants/permissions.js";

const REFRESH_COOKIE_NAME = "co_owner_refresh_token";

const refreshCookieOptions = { 
  httpOnly: true,
  secure: envConfig.NODE_ENV === "production",
  sameSite: envConfig.NODE_ENV === "production" ? "none" as const : "lax" as const,
  maxAge: 7 * 24 * 60 * 60 * 1000,
  path: "/api/v1/auth",
};

export const superAdminLoginController = asyncHandler(
  async (req: Request, res: Response) => {
    const { email, password } = req.body;

    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      !email.trim() ||
      !password
    ) {
      return sendResponse(res , HttpStatus.BAD_REQUEST ,{
        message: "Email and password are required",
        data: null,
      });
    }

    const result = await superAdminLogin({
      email: email.trim().toLowerCase(),
      password,
      userAgent: req.get("user-agent") || undefined,
      ipAddress: req.ip,
    });
    // Refresh token is stored in an HttpOnly cookie.
    res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, refreshCookieOptions);

    return sendResponse(res, HttpStatus.OK, {
      message: "Super Admin login successful",
      data: {
        accessToken: result.accessToken,
        tokenType: "Bearer",
        expiresIn: 900,
        user: result.user,
      },
    });
  }
);



// Tenant side: business owners, managers and employees.
export const tenantLoginController = asyncHandler(async (req: Request, res: Response) => {
  const { email, password } = req.body as { email: string; password: string };

  const result = await tenantLogin({
    email: email.trim().toLowerCase(),
    password,
    userAgent: req.get("user-agent") || undefined,
    ipAddress: req.ip,
  });

  res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, refreshCookieOptions);

  return sendResponse(res, HttpStatus.OK, {
    message: "Login successful",
    data: { accessToken: result.accessToken, tokenType: "Bearer", expiresIn: 900, user: result.user },
  });
});

export const changePasswordController = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
    //   return res.status(401).json({
    //     success: false,
    //     message: "Authentication required",
    //     data: null,
    //   });
      throw new UnauthorizedError("Authentication required");
    }

    const { currentPassword, newPassword } = req.body;

    const result = await changePassword({
      userId: req.user.id,
      currentPassword,
      newPassword,
    });

    // The service revoked all refresh sessions.
    // Clear the browser's refresh-token cookie too.
    res.clearCookie(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      secure: envConfig.NODE_ENV === "production",
      sameSite:
        envConfig.NODE_ENV === "production" ? "none" : "lax",
      path: "/api/v1/auth",
    });

    return sendResponse(res, HttpStatus.OK, {
      message: result.message,
      data: {
        user: result.user,
        requiresLogin: true,
      },
    });
  }
);


export const refreshController = asyncHandler(
  async (req: Request, res: Response) => {
    const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];

    if (!refreshToken) {
      throw new UnauthorizedError("Refresh token is required");
    }

    const result = await refreshAuthSession(refreshToken);

    res.cookie(
      REFRESH_COOKIE_NAME,
      result.refreshToken,
      refreshCookieOptions
    );

    return sendResponse(res, HttpStatus.OK, {
      message: "Access token refreshed successfully",
      data: {
        accessToken: result.accessToken,
        tokenType: "Bearer",
        expiresIn: 900,
        user: result.user,
      },
    });
  }
);


export const meController = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new UnauthorizedError("Authentication required");
    }

    const user = {
      id: req.user.id,
      email: req.user.email,
      role: req.user.role,
      platformRole: req.user.platformRole,
      // Only meaningful for platform staff; every area is NONE for other roles.
      permissions: getPermissions(req.user.platformRole),
      mustChangePassword: req.user.mustChangePassword,
      // Set during "View as tenant": the staff member looking, read-only.
      impersonatedBy: req.user.impersonatedBy ?? null,
    };

    return sendResponse(res, HttpStatus.OK, {
      message: "User profile fetched successfully",
      data: { user },
    });
  }
);


export const forgotPasswordController = asyncHandler(
  async (req: Request, res: Response) => {
    const { email } = req.body;

    await forgotPassword(email);

    return sendResponse(res, 200, {
      message:
        "If your email is registered, a password reset link has been sent.",
      data: null,
    });
  }
);

export const resetPasswordController = asyncHandler(
  async (req: Request, res: Response) => {
    const { token, newPassword } = req.body;

    await resetPassword(token, newPassword);

    return sendResponse(res, 200, {
      message: "Password reset successfully. Please log in again.",
      data: null,
    });
  }
);


//logout

const clearRefreshCookieOptions = {
  httpOnly: true,
  secure: envConfig.NODE_ENV === "production",
  sameSite: envConfig.NODE_ENV === "production" ? "none" as const : "lax" as const,
  path: "/api/v1/auth",
};


export const logoutController = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new UnauthorizedError("Authentication required");
    }

    await logoutAuthSession(
      req.user.id,
      req.user.sessionId
    );

    // Clear the refresh-token cookie in the browser.
    res.clearCookie(
      REFRESH_COOKIE_NAME,
      clearRefreshCookieOptions
    );

    return sendResponse(res, HttpStatus.OK, {
      message: "Logged out successfully",
      data: null,
    });
  }
);


// logout all divices 
export const logoutAllDevicesController = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new UnauthorizedError("Authentication required");
    }

    const sessionsRevoked = await logoutAllDevices(req.user.id);

    // Clear the refresh cookie on the device making this request.
    res.clearCookie(
      REFRESH_COOKIE_NAME,
      clearRefreshCookieOptions
    );

    return sendResponse(res, HttpStatus.OK, {
      message: "Logged out from all devices successfully",
      data: {
        sessionsRevoked,
      },
    });
  }
);



export const getActiveSessionsController = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new UnauthorizedError("Authentication required");
    }

    const sessions = await getActiveSessions(req.user.id);

    const formattedSessions = sessions.map((session) => ({
      sessionId: session.id,
      userAgent: session.userAgent,
      ipAddress: session.ipAddress,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      isCurrentSession: session.id === req.user!.sessionId,
    }));

    return sendResponse(res, HttpStatus.OK, {
      message: "Active sessions fetched successfully",
      data: {
        sessions: formattedSessions,
        totalSessions: formattedSessions.length,
      },
    });
  }
);

export const revokeDeviceSessionController = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new UnauthorizedError("Authentication required");
    }

    const { sessionId } = req.params;

    if (!sessionId || typeof sessionId !== "string") {
      throw new ValidationError("Valid session ID is required");
    }

    await revokeDeviceSession(req.user.id, sessionId);

    // If the user revoked the device making this request,
    // clear that device's refresh-token cookie.
    if (sessionId === req.user.sessionId) {
      res.clearCookie(
        REFRESH_COOKIE_NAME,
        clearRefreshCookieOptions
      );
    }

    return sendResponse(res, HttpStatus.OK, {
      message: "Device session revoked successfully",
      data: {
        sessionId,
      },
    });
  }
);


