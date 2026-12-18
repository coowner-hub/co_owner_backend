import prisma from "../config/db.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import type { CreateBranchInput, UpdateBranchInput } from "../types/super-admin.branch.types.js";
import { UserRole } from "../constants/roles.js";
import ConflictError from "../utils/errors/conflict-error.js";

import {
  branchStatusFor,
  createSubscriptionForBranch,
  planSummary,
  resolveSubscriptionTerms,
} from "./subscription.repository.js";
import { industrySummarySelect } from "./industry.repository.js";

export const createBranchForAdmin = async (
  input: CreateBranchInput
) => {
  return prisma.$transaction(async (tx) => {
    // 1. Check whether the ADMIN exists and is active.
    const admin = await tx.user.findUnique({
      where: {
        id: input.adminId,
      },
      select: {
        id: true,
        role: true,
        status: true,
        deletedAt: true,
        adminProfile: {
          select: {
            id: true,
            businessName: true,
            industry: { select: industrySummarySelect },
          },
        },
      },
    });

    if (
      !admin ||
      admin.role !== UserRole.ADMIN ||
      admin.status !== "ACTIVE" ||
      admin.deletedAt !== null ||
      !admin.adminProfile
    ) {
      throw new NotFoundError("Active admin not found");
    }

    // 2. Work out the subscription: free trial (once per tenant),
    // free plan, or paid plan.
    const terms = await resolveSubscriptionTerms(tx, input, admin.id);

    const now = new Date();

    // 3. Create the new branch.
    const branch = await tx.branch.create({
      data: {
        adminId: admin.id,
        name: input.branchName,
        code: input.branchCode,
        addressLine: input.addressLine,
        area: input.area,
        city: input.city,
        state: input.state,
        pincode: input.pincode,
        phone: input.branchPhone,
        gstin: input.branchGstin,
        // INACTIVE until a pending payment is verified.
        status: branchStatusFor(terms),
      },
    });

    // 4-5. Create subscription, and the payment record for a paid plan.
    const { subscription, payment } = await createSubscriptionForBranch(
      tx,
      branch.id,
      terms,
      input.createdById
    );

    // 6. Create branch tax only when supplied.
    let branchTax = null;

    if (input.taxPercentage !== undefined) {
      branchTax = await tx.branchTax.create({
        data: {
          branchId: branch.id,
          name: "GST",
          percentage: input.taxPercentage,
          isInclusive: input.taxInclusive,
          isActive: true,
          effectiveFrom: now,
          setById: input.createdById,
        },
      });
    }

    return {
      admin: {
        id: admin.id,
        businessName: admin.adminProfile.businessName,
        businessType: admin.adminProfile.industry.code, // industry code, kept for the frontend
        industry: admin.adminProfile.industry,
      },
      branch,
      subscription,
      payment,
      branchTax,
      plan: planSummary(terms),
    };
  });
};


export const getBranchesByAdmin = async (adminId: string) => {
  // Check whether the admin exists and is active.
  const admin = await prisma.user.findFirst({
    where: {
      id: adminId,
      role: UserRole.ADMIN,
      status: "ACTIVE",
      deletedAt: null,
    },
    select: {
      id: true,
      name: true,
      email: true,
      adminProfile: {
        select: {
          businessName: true,
          industry: { select: industrySummarySelect },
        },
      },
    },
  });

  if (!admin || !admin.adminProfile) {
    throw new NotFoundError("Active admin not found");
  }

  const branches = await prisma.branch.findMany({
    where: {
      adminId: admin.id,
      deletedAt: null,
    },
    orderBy: {
      createdAt: "desc",
    },
    include: {
      subscriptions: {
        orderBy: {
          createdAt: "desc",
        },
        take: 1,
        include: {
          plan: {
            select: {
              id: true,
              name: true,
              code: true,
              monthlyPrice: true,
              yearlyPrice: true,
              currency: true,
              maxStaffSeats: true,
            },
          },
        },
      },
      _count: {
        select: {
          employees: true,
        },
      },
    },
  });

  return {
    admin: {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      businessName: admin.adminProfile.businessName,
      businessType: admin.adminProfile.industry.code, // industry code, kept for the frontend
      industry: admin.adminProfile.industry,
    },
    totalBranches: branches.length,
    branches,
  };
};

// Todo : get branch details 
export const getBranchById = async (branchId: string) => {
  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      deletedAt: null,
    },
    include: {
      admin: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          status: true,
        },
      },
      manager: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          status: true,
        },
      },
      subscriptions: {
        orderBy: {
          createdAt: "desc",
        },
        take: 1,
        include: {
          plan: true,
          payments: {
            orderBy: {
              createdAt: "desc",
            },
          },
        },
      },
      _count: {
        select: {
          employees: true,
          services: true,
          products: true,
          appointments: true,
          sales: true,
        },
      },
    },
  });

  if (!branch) {
    throw new NotFoundError("Branch not found");
  }

  return branch;
};

// todo : update branch details 



export const updateBranchDetails = async (
  branchId: string,
  input: UpdateBranchInput
) => {
  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      deletedAt: null,
    },
    select: {
      id: true,
    },
  });

  if (!branch) {
    throw new NotFoundError("Branch not found");
  }

  return prisma.branch.update({
    where: {
      id: branchId,
    },
    data: {
      ...(input.branchName !== undefined && {
        name: input.branchName,
      }),

      ...(input.branchCode !== undefined && {
        code: input.branchCode,
      }),

      ...(input.addressLine !== undefined && {
        addressLine: input.addressLine,
      }),

      ...(input.area !== undefined && {
        area: input.area,
      }),

      ...(input.city !== undefined && {
        city: input.city,
      }),

      ...(input.state !== undefined && {
        state: input.state,
      }),

      ...(input.pincode !== undefined && {
        pincode: input.pincode,
      }),

      ...(input.country !== undefined && {
        country: input.country,
      }),

      ...(input.branchPhone !== undefined && {
        phone: input.branchPhone,
      }),

      ...(input.email !== undefined && {
        email: input.email,
      }),

      ...(input.branchGstin !== undefined && {
        gstin: input.branchGstin,
      }),

      ...(input.latitude !== undefined && {
        latitude: input.latitude,
      }),

      ...(input.longitude !== undefined && {
        longitude: input.longitude,
      }),

      ...(input.timezone !== undefined && {
        timezone: input.timezone,
      }),
    },
  });
};

// Todo : update branch status to suspend or active 

export const updateBranchStatus = async (
  branchId: string,
  status: "ACTIVE" | "SUSPENDED"
) => {
  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      deletedAt: null,
    },
    select: {
      id: true,
      status: true,
    },
  });

  if (!branch) {
    throw new NotFoundError("Branch not found");
  }

  if (branch.status === status) {
    throw new ConflictError(
      `Branch is already ${status.toLowerCase()}`
    );
  }

  return prisma.branch.update({
    where: {
      id: branch.id,
    },
    data: {
      status,
    },
    select: {
      id: true,
      adminId: true,
      name: true,
      code: true,
      status: true,
      updatedAt: true,
    },
  });
};