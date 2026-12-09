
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