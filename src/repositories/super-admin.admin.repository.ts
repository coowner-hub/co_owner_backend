
import prisma from "../config/db.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import type { CreateAdminInput } from "../types/super-admin.admin.types.js";
import { UserRole } from "../constants/roles.js";
import { UpdateAdminBody } from "../schemas/super-admin.admin.schema.js";
import ConflictError from "../utils/errors/conflict-error.js";
import {
  findActiveIndustryByCodeOrThrow,
  industrySummarySelect,
} from "./industry.repository.js";

// AdminProfile with its industry. `businessType` (the industry code) is kept in
// responses because the existing frontend reads it.
const withBusinessType = <T extends { industry: { code: string } }>(profile: T) => ({
  ...profile,
  businessType: profile.industry.code,
});

import {
  branchStatusFor,
  createSubscriptionForBranch,
  planSummary,
  resolveSubscriptionTerms,
} from "./subscription.repository.js";

export const createAdminWithBranch = async (
  input: CreateAdminInput
) => {
  return prisma.$transaction(async (tx) => {
    // 1. Work out the subscription: free trial, free plan, or paid plan.
    // A brand-new tenant has never used a trial (adminId = null).
    const terms = await resolveSubscriptionTerms(tx, input, null);

    // `businessType` is the industry code (e.g. "SALON").
    const industry = await findActiveIndustryByCodeOrThrow(tx, input.businessType);

    const now = new Date();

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
    const adminprofile = withBusinessType(
      await tx.adminProfile.create({
        data: {
          userId: admin.id,
          industryId: industry.id,
          businessName: input.businessName,
          gstin: input.gstin,
        },
        include: { industry: { select: industrySummarySelect } },
      })
    );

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
        // Usable now for a trial, free plan or paid plan; otherwise
        // activated when the pending payment is verified.
        status: branchStatusFor(terms),
      },
    });

    // 5-6. Create subscription, and the payment record for a paid plan
    const { subscription, payment } = await createSubscriptionForBranch(
      tx,
      branch.id,
      terms,
      input.createdById
    );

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
      plan: planSummary(terms),
    };
  });
};

// `businessType` filter is an industry code (e.g. "SALON").
export const findAllTenants = async (businessType?: string) => {
  const tenants = await prisma.user.findMany({
    where: {
      role: UserRole.ADMIN,
      deletedAt: null,
      ...(businessType
        ? {
            adminProfile: {
              is: {
                industry: { code: businessType },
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
          industry: { select: industrySummarySelect },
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
      business: tenant.adminProfile ? withBusinessType(tenant.adminProfile) : null,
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

    // Changing businessType moves the tenant to another industry pack.
    const industry =
      input.businessType !== undefined
        ? await findActiveIndustryByCodeOrThrow(tx, input.businessType)
        : null;

    // Update only the admin profile fields provided in the request.
    const profileData = {
      ...(input.businessName !== undefined && {
        businessName: input.businessName,
      }),
      ...(industry && { industryId: industry.id }),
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
    const updated = await tx.user.findUnique({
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
            industry: { select: industrySummarySelect },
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

    return updated && {
      ...updated,
      adminProfile: updated.adminProfile ? withBusinessType(updated.adminProfile) : null,
    };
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