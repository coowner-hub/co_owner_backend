
import type { SuperAdminLoginBody } from "../schemas/auth.schema.js";

export interface CreateRefreshSessionInput {
  sessionId: string;
  userId: string;
  refreshToken: string;
  userAgent?: string;
  ipAddress?: string;
}

export interface AuthenticatedLoginInput extends SuperAdminLoginBody {
  userAgent?: string;
  ipAddress?: string;
}

export interface ChangePasswordInput {
  userId: string;
  currentPassword: string;
  newPassword: string;
}

export interface RefreshTokenInput {
  refreshToken: string;
}

// password reset 

export interface CreatePasswordResetTokenInput {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface CompletePasswordResetInput {
  tokenHash: string;
  passwordHash: string;
}

export interface SendPasswordResetEmailInput {
  email: string;
  name: string;
  resetToken: string;
}