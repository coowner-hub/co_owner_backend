
import prisma from "../config/db.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import type { CreateAdminInput } from "../types/super-admin.admin.types.js";
import { UserRole } from "../constants/roles.js";
import type { BusinessType } from "../../generated/prisma/client.js";
import { UpdateAdminBody } from "../schemas/super-admin.admin.schema.js";
import ConflictError from "../utils/errors/conflict-error.js";

const addMonths = (date: Date, months: number): Date => {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
};

export const createAdminWithBranch = async (
  input: CreateAdminInput
) => {
  return prisma.$transaction(async (tx) => {
    // 1. Find an active plan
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

    // Pending subscriptions are activated later.
    // Their dates will be reset when payment is confirmed.
    const startsAt = now;
    const endsAt = addMonths(now, plan.durationMonths);

    // 2. Create admin user
    const admin = await tx.user.create({
      data: {
        name: input.name,
        email: input.email,
        phone: input.phone,
        passwordHash: input.passwordHash,
        role: UserRole.ADMIN,
        status: "ACTIVE",
        mustChangePassword: true,
        createdById: input.createdById,
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        status: true,
        mustChangePassword: true,
        createdAt: true,
      },
    });

    // 3. Create business profile
    const adminprofile = await tx.adminProfile.create({
      data: {
        userId: admin.id,
        businessType :input.businessType,
        businessName: input.businessName,
        gstin: input.gstin,
      },
    });

    // 4. Create first branch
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
        status: "INACTIVE",
      },
    });

    // 5. Create subscription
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

    // 6. Create payment record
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
      },
    });

    // 7. Create branch tax only when supplied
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
      admin,
      adminprofile,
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

export const findAllTenants = async (businessType?: BusinessType) => {
  const tenants = await prisma.user.findMany({
    where: {
      role: UserRole.ADMIN,
      deletedAt: null,
      ...(businessType
        ? {
            adminProfile: {
              is: {
                businessType,
              },
            },
          }
        : {}),
    },
    orderBy: {
      createdAt: "desc",
    },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      status: true,
      mustChangePassword: true,
      lastLoginAt: true,
      createdAt: true,
      adminProfile: {
        select: {
          id: true,
          businessType: true,
          businessName: true,
          gstin: true,
          panNumber: true,
          address: true,
          city: true,
          state: true,
        },
      },
      _count: {
        select: {
          ownedBranches: {
            where: {
              deletedAt: null,
            },
          },
        },
      },
    },
  });

  return {
    total: tenants.length,
    businessType: businessType ?? null,
    tenants: tenants.map((tenant) => ({
      id: tenant.id,
      name: tenant.name,
      email: tenant.email,
      phone: tenant.phone,
      status: tenant.status,
      mustChangePassword: tenant.mustChangePassword,
      lastLoginAt: tenant.lastLoginAt,
      createdAt: tenant.createdAt,
      business: tenant.adminProfile,
      totalBranches: tenant._count.ownedBranches,
    })),
  };
};





export const updateAdminDetails = async (
  adminId: string,
  input: UpdateAdminBody
) => {
  return prisma.$transaction(async (tx) => {
    const admin = await tx.user.findFirst({
      where: {
        id: adminId,
        role: UserRole.ADMIN,
        deletedAt: null,
      },
      select: {
        id: true,
        adminProfile: {
          select: {
            id: true,
          },
        },
      },
    });

    if (!admin || !admin.adminProfile) {
      throw new NotFoundError("Admin not found");
    }

    // Update only the user fields provided in the request.
    const userData = {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.email !== undefined && { email: input.email }),
      ...(input.phone !== undefined && { phone: input.phone }),
    };

    // Update only the admin profile fields provided in the request.
    const profileData = {
      ...(input.businessName !== undefined && {
        businessName: input.businessName,
      }),
      ...(input.businessType !== undefined && {
        businessType: input.businessType,
      }),
      ...(input.gstin !== undefined && { gstin: input.gstin }),
      ...(input.panNumber !== undefined && {
        panNumber: input.panNumber,
      }),
      ...(input.address !== undefined && { address: input.address }),
      ...(input.city !== undefined && { city: input.city }),
      ...(input.state !== undefined && { state: input.state }),
      ...(input.notes !== undefined && { notes: input.notes }),
    };

    if (Object.keys(userData).length > 0) {
      await tx.user.update({
        where: { id: admin.id },
        data: userData,
      });
    }

    if (Object.keys(profileData).length > 0) {
      await tx.adminProfile.update({
        where: { userId: admin.id },
        data: profileData,
      });
    }

    // Return the updated details.
    return tx.user.findUnique({
      where: { id: admin.id },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        status: true,
        mustChangePassword: true,
        createdAt: true,
        updatedAt: true,
        adminProfile: {
          select: {
            businessName: true,
            businessType: true,
            gstin: true,
            panNumber: true,
            address: true,
            city: true,
            state: true,
            notes: true,
          },
        },
      },
    });
  });
};



export const updateAdminStatus = async (
  adminId: string,
  status: "ACTIVE" | "SUSPENDED",
  reason: string
) => {
  return prisma.$transaction(async (tx) => {
    const admin = await tx.user.findFirst({
      where: {
        id: adminId,
        role: UserRole.ADMIN,
        deletedAt: null,
      },
      select: {
        id: true,
        status: true,
      },
    });

    if (!admin) {
      throw new NotFoundError("Admin not found");
    }

    if (admin.status === status) {
      throw new ConflictError(
        `Admin account is already ${status.toLowerCase()}`
      );
    }

    if (status === "SUSPENDED") {
      await tx.refreshToken.updateMany({
        where: {
          userId: admin.id,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });
    }

    return tx.user.update({
      where: {
        id: admin.id,
      },
      data: {
        status,
        statusReason: reason,
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        status: true,
        statusReason: true,
        updatedAt: true,
      },
    });
  });
};