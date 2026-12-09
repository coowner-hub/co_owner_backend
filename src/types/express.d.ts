
// import type { UserRole } from "../constants/roles.js";
import type { Role } from "../../generated/prisma/client.js";
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
        role: Role;
        sessionId: string;
        mustChangePassword: boolean;
      };
    }
  }
}

export {};
