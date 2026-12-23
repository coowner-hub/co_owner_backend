
import { createHash } from "node:crypto";
import prisma from "../config/db.js";
import { CompletePasswordResetInput, CreatePasswordResetTokenInput } from "../types/auth.types.js";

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
    // Revoke all previous sessions for this user. logout all prious sessions 

    // await tx.refreshToken.updateMany({
    //   where: {
    //     userId,
    //     revokedAt: null,
    //   },
    //   data: {
    //     revokedAt: new Date(),
    //   },
    // });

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
      platformRole: true,
      status: true,
      mustChangePassword: true,
      lastActiveAt: true,
      // Branch staff are blocked while their tenant (the branch owner) is suspended.
      managedBranch: { select: { admin: { select: { status: true, deletedAt: true } } } },
      employeeProfile: {
        select: { branch: { select: { admin: { select: { status: true, deletedAt: true } } } } },
      },
    },
  });
};

// Record that the user was active (shown as "last active" in the admin panel).
export const touchUserLastActive = async (userId: string) => {
  return prisma.user.update({
    where: { id: userId },
    data: { lastActiveAt: new Date() },
    select: { id: true },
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



// password reset 

// interface CreatePasswordResetTokenInput {
//   userId: string;
//   tokenHash: string;
//   expiresAt: Date;
// }


export const findUserForPasswordReset = async (email: string) => {
  return prisma.user.findFirst({
    where: {
      email,
      deletedAt: null,
    },
    select: {
      id: true,
      name: true,
      email: true,
      status: true,
    },
  });
}; 

export const createPasswordResetToken = async ({
  userId,
  tokenHash,
  expiresAt,
}: CreatePasswordResetTokenInput) => {
  return prisma.$transaction(async (tx) => {
    const now = new Date();

    // Invalidate previous unused reset tokens.
    await tx.passwordResetToken.updateMany({
      where: {
        userId,
        usedAt: null,
      },
      data: {
        usedAt: now,
      },
    });

    return tx.passwordResetToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt,
      },
    });
  });
};

// interface CompletePasswordResetInput {
//   tokenHash: string;
//   passwordHash: string;
// }

export const completePasswordReset = async ({
  tokenHash,
  passwordHash,
}: CompletePasswordResetInput): Promise<boolean> => {
  return prisma.$transaction(async (tx) => {
    const now = new Date();

    const resetRecord = await tx.passwordResetToken.findFirst({
      where: {
        tokenHash,
        usedAt: null,
        expiresAt: {
          gt: now,
        },
      },
      select: {
        id: true,
        userId: true,
        user: {
          select: {
            status: true,
            deletedAt: true,
          },
        },
      },
    });

    if (
      !resetRecord ||
      resetRecord.user.status !== "ACTIVE" ||
      resetRecord.user.deletedAt !== null
    ) {
      return false;
    }

    // Conditional update prevents using the same token twice.
    const consumed = await tx.passwordResetToken.updateMany({
      where: {
        id: resetRecord.id,
        tokenHash,
        usedAt: null,
        expiresAt: {
          gt: now,
        },
      },
      data: {
        usedAt: now,
      },
    });

    if (consumed.count !== 1) {
      return false;
    }

    await tx.user.update({
      where: {
        id: resetRecord.userId,
      },
      data: {
        passwordHash,
        mustChangePassword: false,
      },
    });

    // Revoke all active refresh sessions.
    await tx.refreshToken.updateMany({
      where: {
        userId: resetRecord.userId,
        revokedAt: null,
      },
      data: {
        revokedAt: now,
      },
    });

    // Invalidate any other outstanding reset links.
    await tx.passwordResetToken.updateMany({
      where: {
        userId: resetRecord.userId,
        usedAt: null,
      },
      data: {
        usedAt: now,
      },
    });

    return true;
  });
};


// logout 


export const revokeRefreshSession = async (
  sessionId: string,
  userId: string
): Promise<void> => {
  await prisma.refreshToken.updateMany({
    where: {
      id: sessionId,
      userId,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });
};


//logout all

export const revokeAllRefreshSessions = async (
  userId: string
): Promise<number> => {
  const result = await prisma.refreshToken.updateMany({
    where: {
      userId,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });

  return result.count;
};


// getting & remove the active divice


export const findActiveRefreshSessions = async (userId: string) => {
  const now = new Date();

  return prisma.refreshToken.findMany({
    where: {
      userId,
      revokedAt: null,
      expiresAt: {
        gt: now,
      },
    },
    select: {
      id: true,
      userAgent: true,
      ipAddress: true,
      createdAt: true,
      expiresAt: true,
    },
    orderBy: {
      createdAt: "desc",
    },
  });
};

export const revokeUserRefreshSession = async (
  sessionId: string,
  userId: string
): Promise<boolean> => {
  const result = await prisma.refreshToken.updateMany({
    where: {
      id: sessionId,
      userId,
      revokedAt: null,
      expiresAt: {
        gt: new Date(),
      },
    },
    data: {
      revokedAt: new Date(),
    },
  });

  return result.count === 1;
};


// Business a tenant-side user works for: the owner's own, or the branch of a
// manager or employee. Also says whether that business (its owner) is active.
export const findTenantContextForUser = async (userId: string) => {
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      role: true,
      adminProfile: { select: { businessName: true } },
      managedBranch: {
        select: {
          id: true,
          name: true,
          deletedAt: true,
          admin: { select: { id: true, status: true, deletedAt: true, adminProfile: { select: { businessName: true } } } },
        },
      },
      employeeProfile: {
        select: {
          deletedAt: true,
          branch: {
            select: {
              id: true,
              name: true,
              deletedAt: true,
              admin: { select: { id: true, status: true, deletedAt: true, adminProfile: { select: { businessName: true } } } },
            },
          },
        },
      },
    },
  });
};
