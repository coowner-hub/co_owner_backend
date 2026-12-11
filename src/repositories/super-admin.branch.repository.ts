import prisma from "../config/db.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import type { CreateBranchInput } from "../types/super-admin.branch.types.js";
import { UserRole } from "../constants/roles.js";

const addMonths = (date: Date, months: number): Date => {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
};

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
            businessType: true,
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

    // 2. Find an active subscription plan.
    const plan = await tx.plan.findFirst({
      where: {
        code: input.planCode,
        isActive: true,
      },
    });

    if (!plan) {
      throw new NotFoundError("Active subscription plan not found");
    }

    const now = new Date();

    const startsAt = now;
    const endsAt = addMonths(now, plan.durationMonths);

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
        status: "ACTIVE",
      },
    });

    // 4. Create subscription for this branch.
    const subscription = await tx.subscription.create({
      data: {
        branchId: branch.id,
        planId: plan.id,
        status:
          input.paymentStatus === "SUCCESS"
            ? "ACTIVE"
            : "PENDING",
        startsAt,
        endsAt,
        pricePaid: plan.price,
        maxEmployees: plan.maxEmployees,
        createdById: input.createdById,
      },
    });

    // 5. Create payment record.
    const payment = await tx.subscriptionPayment.create({
      data: {
        subscriptionId: subscription.id,
        amount: plan.price,
        currency: plan.currency,
        method: input.paymentMethod,
        status: input.paymentStatus,
        referenceNo: input.referenceNo,
        recordedById: input.createdById,
        paidAt:
          input.paymentStatus === "SUCCESS"
            ? now
            : null,
        verifiedById:
          input.paymentStatus === "SUCCESS"
            ? input.createdById
            : null,
        verifiedAt:
          input.paymentStatus === "SUCCESS"
            ? now
            : null,
      },
    });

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
        businessType: admin.adminProfile.businessType,
      },
      branch,
      subscription,
      payment,
      branchTax,
      plan: {
        name: plan.name,
        code: plan.code,
        durationMonths: plan.durationMonths,
        maxEmployees: plan.maxEmployees,
        price: plan.price,
        currency: plan.currency,
      },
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
          businessType: true,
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
              durationMonths: true,
              price: true,
              currency: true,
              maxEmployees: true,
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
      businessType: admin.adminProfile.businessType,
    },
    totalBranches: branches.length,
    branches,
  };
};