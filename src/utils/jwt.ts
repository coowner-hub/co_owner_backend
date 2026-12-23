
// import jwt, { SignOptions, JwtPayload } from "jsonwebtoken";
// import envConfig from "../config/env.config.js";
// import { UserRole } from "../constants/roles.js";
// // export type UserRole =
// //   | "SUPER_ADMIN"
// //   | "ADMIN"
// //   | "MANAGER"
// //   | "EMPLOYEE";

// export interface TokenPayload {
//   userId: string;
//   email: string;
//   role: UserRole;
//   organizationId?: string;
//   branchId?: string;
// }

// export interface CustomJwtPayload extends JwtPayload {
//   userId: string;
//   email: string;
//   role: UserRole;
//   organizationId?: string;
//   branchId?: string;
//   tokenType: "access" | "refresh";
// }

// const ACCESS_TOKEN_EXPIRY: SignOptions["expiresIn"] = "15m";
// const REFRESH_TOKEN_EXPIRY: SignOptions["expiresIn"] = "7d";

// export const generateAccessToken = (
//   payload: TokenPayload
// ): string => {
//   return jwt.sign(
//     {
//       ...payload,
//       tokenType: "access",
//     },
//     envConfig.JWT_ACCESS_SECRET,
//     {
//       expiresIn: ACCESS_TOKEN_EXPIRY,
//     }
//   );
// };

// export const generateRefreshToken = (
//   payload: TokenPayload
// ): string => {
//   return jwt.sign(
//     {
//       userId: payload.userId,
//       tokenType: "refresh",
//     },
//     envConfig.JWT_REFRESH_SECRET,
//     {
//       expiresIn: REFRESH_TOKEN_EXPIRY,
//     }
//   );
// };

// export const verifyAccessToken = (
//   token: string
// ): CustomJwtPayload => {
//   const decoded = jwt.verify(
//     token,
//     envConfig.JWT_ACCESS_SECRET
//   );

//   if (
//     typeof decoded === "string" ||
//     decoded.tokenType !== "access" ||
//     typeof decoded.userId !== "string" ||
//     typeof decoded.email !== "string" ||
//     !["SUPER_ADMIN", "ADMIN", "MANAGER", "EMPLOYEE"].includes(
//       decoded.role as string
//     )
//   ) {
//     throw new Error("Invalid access token");
//   }

//   return decoded as CustomJwtPayload;
// };

// export const verifyRefreshToken = (
//   token: string
// ): Pick<CustomJwtPayload, "userId" | "tokenType"> => {
//   const decoded = jwt.verify(
//     token,
//     envConfig.JWT_REFRESH_SECRET
//   );

//   if (
//     typeof decoded === "string" ||
//     decoded.tokenType !== "refresh" ||
//     typeof decoded.userId !== "string"
//   ) {
//     throw new Error("Invalid refresh token");
//   }

//   return decoded as Pick<CustomJwtPayload, "userId" | "tokenType">;
// };




import jwt, { SignOptions, JwtPayload } from "jsonwebtoken";
import envConfig from "../config/env.config.js";
// import { UserRole } from "../constants/roles.js";
import type { Role } from "../../generated/prisma/client.js";

export interface TokenPayload {
  userId: string;
  email: string;
  role: Role;
  sessionId: string;
  organizationId?: string;
  branchId?: string;
  impersonatorId?: string; // "View as tenant": the platform staff member
}

export interface CustomJwtPayload extends JwtPayload {
  userId: string;
  email: string;
  role: Role;
  sessionId: string;
  organizationId?: string;
  branchId?: string;
  impersonatorId?: string;
  tokenType: "access" | "refresh";
}

const ACCESS_TOKEN_EXPIRY: SignOptions["expiresIn"] = "15m";
const REFRESH_TOKEN_EXPIRY: SignOptions["expiresIn"] = "7d";

// Generate access token
export const generateAccessToken = (
  payload: TokenPayload
): string => {
  return jwt.sign(
    {
      ...payload,
      tokenType: "access",
    },
    envConfig.JWT_ACCESS_SECRET,
    {
      expiresIn: ACCESS_TOKEN_EXPIRY,
    }
  );
};

// Generate refresh token
export const generateRefreshToken = (
  userId: string,
  sessionId: string
): string => {
  return jwt.sign(
    {
      userId,
      sessionId,
      tokenType: "refresh",
    },
    envConfig.JWT_REFRESH_SECRET,
    {
      expiresIn: REFRESH_TOKEN_EXPIRY,
      jwtid: sessionId,
    }
  );
};

// Verify access token
export const verifyAccessToken = (
  token: string
): CustomJwtPayload => {
  const decoded = jwt.verify(
    token,
    envConfig.JWT_ACCESS_SECRET
  );

  if (
    typeof decoded === "string" ||
    decoded.tokenType !== "access" ||
    typeof decoded.userId !== "string" ||
    typeof decoded.email !== "string" ||
    typeof decoded.sessionId !== "string" ||
    !["SUPER_ADMIN", "ADMIN", "MANAGER", "EMPLOYEE"].includes(
      decoded.role as string
    )
  ) {
    throw new Error("Invalid access token");
  }

  return decoded as CustomJwtPayload;
};

// Verify refresh token
export const verifyRefreshToken = (
  token: string
): Pick<
  CustomJwtPayload,
  "userId" | "tokenType" | "sessionId"
> => {
  const decoded = jwt.verify(
    token,
    envConfig.JWT_REFRESH_SECRET
  );

  if (
    typeof decoded === "string" ||
    decoded.tokenType !== "refresh" ||
    typeof decoded.userId !== "string" ||
    typeof decoded.sessionId !== "string" ||
    decoded.jti !== decoded.sessionId
  ) {
    throw new Error("Invalid refresh token");
  }

  return decoded as Pick<
    CustomJwtPayload,
    "userId" | "tokenType" | "sessionId"
  >;
};
