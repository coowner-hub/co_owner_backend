
import { createHash } from "node:crypto";
import prisma from "../config/db.js";

interface CreateRefreshSessionInput {
  sessionId: string;
  userId: string;
  refreshToken: string;
  userAgent?: string;
  ipAddress?: string;
}

const hashToken = (token: string): string => {
  return createHash("sha256").update(token).digest("hex");
};

export const findUserByEmail = async (email: string) => {
  return prisma.user.findUnique({
    where: { email },
  });
};

export const createRefreshSession = async ({
  sessionId,
  userId,
  refreshToken,
  userAgent,
  ipAddress,
}: CreateRefreshSessionInput) => {
  const tokenHash = hashToken(refreshToken);

  const expiresAt = new Date(
    Date.now() + 7 * 24 * 60 * 60 * 1000
  );

  return prisma.$transaction(async (tx) => {
    // Revoke all previous sessions for this user.
    await tx.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    // Create the new refresh-token session.
    await tx.refreshToken.create({
      data: {
        id: sessionId,
        userId,
        tokenHash,
        userAgent,
        ipAddress,
        expiresAt,
      },
    });

    // Update last login time.
    await tx.user.update({
      where: { id: userId },
      data: {
        lastLoginAt: new Date(),
      },
    });
  });
};



interface UpdatePasswordInput {
  userId: string;
  passwordHash: string;
}

export const updateUserPassword = async ({
  userId,
  passwordHash,
}: UpdatePasswordInput) => {
  return prisma.$transaction(async (tx) => {
    const updatedUser = await tx.user.update({
      where: {
        id: userId,
      },
      data: {
        passwordHash,
        mustChangePassword: false,
      },
      select: {
        id: true,
        email: true,
        mustChangePassword: true,
      },
    });

    // Revoke every refresh session for this user.
    await tx.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    return updatedUser;
  });
};


// Find user for authentication middleware
export const findUserForAuthentication = async (userId: string) => {
  return prisma.user.findFirst({
    where: {
      id: userId,
      deletedAt: null,
    },
    select: {
      id: true,
      email: true,
      role: true,
      status: true,
      mustChangePassword: true,
    },
  });
};

// Find user for password change
export const findUserForPasswordChange = async (userId: string) => {
  return prisma.user.findFirst({
    where: {
      id: userId,
      deletedAt: null,
    },
    select: {
      id: true,
      passwordHash: true,
      status: true,
    },
  });
};



export const findValidRefreshSession = async (
  sessionId: string,
  userId: string
) => {
  return prisma.refreshToken.findFirst({
    where: {
      id: sessionId,
      userId,   
      revokedAt: null,
      expiresAt: {
        gt: new Date(),
      },
    },
    select: {
      id: true,
    },
  });
};


export const findUserForRefresh = async (userId: string) => {
  return prisma.user.findFirst({
    where: {
      id: userId,
      deletedAt: null,
    },
    select: {
      id: true,
      email: true,
      role: true,
      status: true,
      mustChangePassword: true,
    },
  });
};

// export const findRefreshSession = async (
//   sessionId: string,
//   userId: string
// ) => {
//   return prisma.refreshToken.findFirst({
//     where: {
//       id: sessionId,
//       userId,
//       revokedAt: null,
//       expiresAt: {
//         gt: new Date(),
//       },
//     },
//   });
// };

export const rotateRefreshSession = async (
  sessionId: string,
  userId: string,
  oldRefreshToken: string,
  newRefreshToken: string
): Promise<boolean> => {
  const oldTokenHash = hashToken(oldRefreshToken);
  const newTokenHash = hashToken(newRefreshToken);

  const result = await prisma.refreshToken.updateMany({
    where: {
      id: sessionId,
      userId,
      tokenHash: oldTokenHash,
      revokedAt: null,
      expiresAt: {
        gt: new Date(),
      },
    },
    data: {
      tokenHash: newTokenHash,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });

  return result.count === 1;
};

