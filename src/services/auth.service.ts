
import { createHash, randomBytes, randomUUID } from "node:crypto";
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
import { getPermissions } from "../constants/permissions.js";
import {
  findUserByEmail,
  createRefreshSession,
  findUserForPasswordChange,
  updateUserPassword,
  findUserForRefresh,
  rotateRefreshSession,
  findValidRefreshSession,
  findUserForPasswordReset,
  createPasswordResetToken,
  completePasswordReset,
  revokeRefreshSession,
  revokeAllRefreshSessions,
  findActiveRefreshSessions,
  revokeUserRefreshSession,
  findTenantContextForUser,
} from "../repositories/auth.repository.js";


import type { ChangePasswordInput } from "../types/auth.types.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import ForbiddenError from "../utils/errors/forbidden-error.js";
import HttpStatus from "../constants/http-status.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { sendPasswordResetEmail } from "./email.service.js";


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
      platformRole: user.platformRole,
      permissions: getPermissions(user.platformRole),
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

// forgot password 

const hashResetToken = (token: string): string => {
  return createHash("sha256").update(token).digest("hex");
};

export const forgotPassword = async (email: string): Promise<void> => {
  const user = await findUserForPasswordReset(email);

  // Do not reveal whether the email is registered.
  if (!user || user.status !== "ACTIVE") {
    return;
  }

  // Generate a cryptographically secure token.
  const resetToken = randomBytes(32).toString("hex");

  const tokenHash = hashResetToken(resetToken);

  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  await createPasswordResetToken({
    userId: user.id,
    tokenHash,
    expiresAt,
  });

  await sendPasswordResetEmail({
    email: user.email,
    name: user.name,
    resetToken,
  });
};

export const resetPassword = async (
  token: string,
  newPassword: string
): Promise<void> => {
  const tokenHash = hashResetToken(token);

  const passwordHash = await hashPassword(newPassword);

  const isResetSuccessful = await completePasswordReset({
    tokenHash,
    passwordHash,
  });

  if (!isResetSuccessful) {
    throw new UnauthorizedError(
      "Invalid or expired password reset link"
    );
  }
};

//logout


export const logoutAuthSession = async (
  userId: string,
  sessionId: string
): Promise<void> => {
  await revokeRefreshSession(sessionId, userId);
};


// logout all divices
export const logoutAllDevices = async (
  userId: string
): Promise<number> => {
  return revokeAllRefreshSessions(userId);
};


// get active device & remove particular divice 


export const getActiveSessions = async (userId: string) => {
  return findActiveRefreshSessions(userId);
};

export const revokeDeviceSession = async (
  userId: string,
  sessionId: string
): Promise<void> => {
  const revoked = await revokeUserRefreshSession(
    sessionId,
    userId
  );

  if (!revoked) {
    throw new NotFoundError(
      "Active session not found"
    );
  }
};


// Login for the tenant side: business owners (ADMIN), branch managers and
// employees. Platform staff use /auth/super-admin/login instead.
export const tenantLogin = async ({ email, password, userAgent, ipAddress }: SuperAdminLoginInput) => {
  const user = await findUserByEmail(email);
  const invalid = () => new ApiError({ statusCode: HttpStatus.UNAUTHORIZED, message: "Invalid email or password" });

  if (!user || user.deletedAt) throw invalid();
  if (!(await comparePassword(password, user.passwordHash))) throw invalid();

  if (user.role === UserRole.SUPER_ADMIN) {
    throw new ForbiddenError("Platform staff sign in through the super admin portal");
  }

  if (user.status !== "ACTIVE") throw new ForbiddenError("Your account is not active");

  const context = await findTenantContextForUser(user.id);
  const branch = context?.managedBranch ?? context?.employeeProfile?.branch ?? null;

  // Staff of a suspended or deleted business cannot sign in (same rule as authenticate).
  if (user.role !== UserRole.ADMIN) {
    if (!branch || branch.deletedAt || context?.employeeProfile?.deletedAt) {
      throw new ForbiddenError("Your account is not linked to an active branch");
    }
    if (branch.admin.status !== "ACTIVE" || branch.admin.deletedAt) {
      throw new ForbiddenError("Your business account is suspended. Contact the owner");
    }
  }

  const sessionId = randomUUID();
  const accessToken = generateAccessToken({ userId: user.id, email: user.email, role: user.role, sessionId });
  const refreshToken = generateRefreshToken(user.id, sessionId);

  await createRefreshSession({ sessionId, userId: user.id, refreshToken, userAgent, ipAddress });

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
      business:
        user.role === UserRole.ADMIN
          ? { adminId: user.id, businessName: context?.adminProfile?.businessName ?? null, branch: null }
          : {
              adminId: branch!.admin.id,
              businessName: branch!.admin.adminProfile?.businessName ?? null,
              branch: { id: branch!.id, name: branch!.name },
            },
    },
  };
};
