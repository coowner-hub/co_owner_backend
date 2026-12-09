
import { Request, Response } from "express";
import envConfig from "../config/env.config.js";
import sendResponse from "../utils/api-response.js";
import asyncHandler from "../utils/async-handler.js";
import { changePassword, refreshAuthSession, superAdminLogin } from "../services/auth.service.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import HttpStatus from "../constants/http-status.js";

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
      return res.status(400).json({
        success: false,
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
    console.log("Result : " ,result)
    // Refresh token is stored in an HttpOnly cookie.
    res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, refreshCookieOptions);

    return sendResponse(res, 200, {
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
      mustChangePassword: req.user.mustChangePassword,
    };

    return sendResponse(res, HttpStatus.OK, {
      message: "User profile fetched successfully",
      data: { user },
    });
  }
);