
import prisma from "../config/db.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import type { CreateAdminInput } from "../types/super-admin.admin.types.js";
import { UserRole } from "../constants/roles.js";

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
