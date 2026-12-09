
import { randomUUID } from "node:crypto";
import ApiError from "../utils/errors/api-error.js";
import {
  comparePassword,
  hashPassword
} from "../utils/password.js";
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
} from "../utils/jwt.js";
import { UserRole } from "../constants/roles.js";
import {
  findUserByEmail,
  createRefreshSession,
  findUserForPasswordChange,
  updateUserPassword,
  findUserForRefresh,
  rotateRefreshSession,
  findValidRefreshSession
} from "../repositories/auth.repository.js";


import type { ChangePasswordInput } from "../types/auth.types.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import ForbiddenError from "../utils/errors/forbidden-error.js";
import HttpStatus from "../constants/http-status.js";
import NotFoundError from "../utils/errors/not-found-error.js";


interface SuperAdminLoginInput {
  email: string;
  password: string;
  userAgent?: string;
  ipAddress?: string;
}

export const superAdminLogin = async ({
  email,
  password,
  userAgent,
  ipAddress,
}: SuperAdminLoginInput) => {
  const user = await findUserByEmail(email);

  // Use the same response for an unknown email or wrong password.
  if (!user || user.deletedAt) {
    throw new ApiError({
      statusCode: HttpStatus.UNAUTHORIZED,
      message: "Invalid email or password",
    });
  }

  const isPasswordValid = await comparePassword(
    password,
    user.passwordHash
  );

  if (!isPasswordValid) {
    throw new ApiError({
      statusCode: HttpStatus.UNAUTHORIZED,
      message: "Invalid email or password",
    });
  }

  if (user.role !== UserRole.SUPER_ADMIN) {
    throw new ForbiddenError("You are not authorized to access this portal");
  }

  if (user.status !== "ACTIVE") {
    throw new ForbiddenError("Your account is not active");
  }

  // Generate a unique session ID.
  const sessionId = randomUUID();

  // Generate tokens for this session.
  const accessToken = generateAccessToken({
    userId: user.id,
    email: user.email,
    role: UserRole.SUPER_ADMIN,
    sessionId,
  });

  const refreshToken = generateRefreshToken(
    user.id,
    sessionId
  );

  // Store only the hashed refresh token.
  await createRefreshSession({
    sessionId,
    userId: user.id,
    refreshToken,
    userAgent,
    ipAddress,
  });

  return {
    accessToken,
    refreshToken,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      mustChangePassword: user.mustChangePassword,
    },
  };
};



export const changePassword = async ({
  userId,
  currentPassword,
  newPassword,
}: ChangePasswordInput) => {
const user = await findUserForPasswordChange(userId);

  if (!user) {
    throw new NotFoundError("User account not found");
  }

  if (user.status !== "ACTIVE") {
    throw new ForbiddenError("Your account is not active");
  }

  const isCurrentPasswordValid = await comparePassword(
    currentPassword,
    user.passwordHash
  );

  if (!isCurrentPasswordValid) {
    throw new ApiError({
      statusCode: HttpStatus.BAD_REQUEST,
      message: "Current password is incorrect",
    });
  }

  const isSamePassword = await comparePassword(
    newPassword,
    user.passwordHash
  );

  if (isSamePassword) {
    throw new ApiError({
      statusCode: HttpStatus.BAD_REQUEST,
      message: "New password must be different from current password",
    });
  }

  const passwordHash = await hashPassword(newPassword);

  const updatedUser = await updateUserPassword({
    userId,
    passwordHash,
  });

  return {
    user: updatedUser,
    message: "Password changed successfully. Please log in again.",
  };
};


export const refreshAuthSession = async (refreshToken: string) => {
  let decoded;

  try {
    decoded = verifyRefreshToken(refreshToken);
  } catch {
    throw new UnauthorizedError("Invalid or expired refresh token");
  }

  const user = await findUserForRefresh(decoded.userId);

  if (!user) {
    throw new UnauthorizedError("Invalid refresh session");
  }

  if (user.status !== "ACTIVE") {
    throw new ForbiddenError("Your account is not active");
  }

  const session = await findValidRefreshSession(
    decoded.sessionId,
    user.id
  );

  if (!session) {
    throw new UnauthorizedError("Invalid or expired refresh session");
  }

  const newRefreshToken = generateRefreshToken(
    user.id,
    decoded.sessionId
  );

  const rotated = await rotateRefreshSession(
    decoded.sessionId,
    user.id,
    refreshToken,
    newRefreshToken
  );

  if (!rotated) {
    throw new UnauthorizedError("Refresh token is invalid or already used");
  }

  const newAccessToken = generateAccessToken({
    userId: user.id,
    email: user.email,
    role: user.role,
    sessionId: decoded.sessionId,
  });

  return {
    accessToken: newAccessToken,
    refreshToken: newRefreshToken,
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
    },
  };
};