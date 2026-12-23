
// import type { UserRole } from "../constants/roles.js";
import type { PlatformRole, Role } from "../../generated/prisma/client.js";
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
        role: Role;
        platformRole: PlatformRole | null; // only for platform staff

        sessionId: string;
        mustChangePassword: boolean;
        impersonatedBy?: string | null; // staff id during "View as tenant" (read-only)
      };
    }
  }
}

export {};
