
import prisma from "../config/db.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { activateSubscription, addBillingCycle } from "./subscription.repository.js";
import { issueInvoicesForSubscription } from "./invoice.repository.js";

export const findPendingPayments = async () => {
  return prisma.subscriptionPayment.findMany({
    where: {
      status: "PENDING",
    },
    orderBy: {
      createdAt: "desc",
    },
    include: {
      subscription: {
        include: {
          branch: {
            include: {
              admin: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                  phone: true,
                  adminProfile: {
                    select: {
                      businessName: true,
                      gstin: true,
                    },
                  },
                },
              },
            },
          },
          plan: {
            select: {
              id: true,
              name: true,
              code: true,
              monthlyPrice: true,
              yearlyPrice: true,
              maxStaffSeats: true,
            },
          },
        },
      },
      recordedBy: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
        },
      },
    },
  });
};

export const verifyPayment = async (
  paymentId: string,
  superAdminId: string,
  verificationNotes?: string
) => {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.subscriptionPayment.findUnique({
      where: {
        id: paymentId,
      },
      include: {
        subscription: {
          include: {
            plan: true,
          },
        },
      },
    });

    if (!payment) {
      throw new NotFoundError("Payment not found");
    }

    if (payment.status !== "PENDING") {
      throw new ConflictError(
        "Only pending payments can be verified"
      );
    }

    const subscription = payment.subscription;

    if (
      subscription.status === "CANCELLED" ||
      subscription.status === "SUSPENDED"
    ) {
      throw new ConflictError(
        "Cancelled or suspended subscriptions cannot be activated through payment verification"
      );
    }

    const now = new Date();

    if (subscription.billingCycle === "TRIAL") {
      throw new ConflictError("Trial subscriptions have no payments to verify");
    }

    // A PENDING row (new branch, plan change or renewal) starts by the
    // activation rules: renewals wait for the current period, others start now.
    if (subscription.status === "PENDING") {
      const updatedPayment = await tx.subscriptionPayment.update({
        where: { id: payment.id },
        data: {
          status: "SUCCESS",
          paidAt: now,
          verifiedById: superAdminId,
          verifiedAt: now,
          notes: verificationNotes,
        },
      });

      const updatedSubscription = await activateSubscription(tx, subscription.id, now);

      return { payment: updatedPayment, subscription: updatedSubscription };
    }

    // If subscription is active, extend from its existing expiry.
    // Otherwise, start a new subscription period from today.
    const isActive = subscription.status === "ACTIVE";

    const startDate = isActive
      ? subscription.startsAt
      : now;

    const renewalBaseDate =
      isActive && subscription.endsAt > now
        ? subscription.endsAt
        : now;

    // One billing period (1 month or 1 year) per verified payment.
    const endDate = addBillingCycle(
      renewalBaseDate,
      subscription.billingCycle
    );

    // Update payment verification details
    const updatedPayment = await tx.subscriptionPayment.update({
      where: {
        id: payment.id,
      },
      data: {
        status: "SUCCESS",
        paidAt: now,
        verifiedById: superAdminId,
        verifiedAt: now,
        notes : verificationNotes,
      },
    });

    // Activate or extend subscription
    const updatedSubscription = await tx.subscription.update({
      where: {
        id: subscription.id,
      },
      data: {
        status: "ACTIVE",
        startsAt: startDate,
        endsAt: endDate,
      },
    });

    // Activate the branch after successful payment verification
    await tx.branch.update({
      where: {
        id: subscription.branchId,
      },
      data: {
        status: "ACTIVE",
      },
    });

    await issueInvoicesForSubscription(tx, subscription.id);

    return {
      payment: updatedPayment,
      subscription: updatedSubscription,
    };
  });
};


// Reject pending payment
export const rejectPayment = async (
  paymentId: string,
  superAdminId: string,
  verificationNotes: string
) => {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.subscriptionPayment.findUnique({
      where: {
        id: paymentId,
      },
    });

    if (!payment) {
      throw new NotFoundError("Payment not found");
    }

    if (payment.status !== "PENDING") {
      throw new ConflictError(
        "Only pending payments can be rejected"
      );
    }

    const now = new Date();

    const rejected = await tx.subscriptionPayment.update({
      where: {
        id: payment.id,
      },
      data: {
        status: "FAILED",
        verifiedById: superAdminId,
        verifiedAt: now,
        notes : verificationNotes,
      },
    });

    // A PENDING subscription with no other payment can never start: close it,
    // so the branch can be offered a new plan or renewal.
    const otherPayments = await tx.subscriptionPayment.count({
      where: {
        subscriptionId: payment.subscriptionId,
        status: { in: ["PENDING", "SUCCESS"] },
      },
    });

    if (otherPayments === 0) {
      await tx.subscription.updateMany({
        where: { id: payment.subscriptionId, status: "PENDING" },
        data: { status: "CANCELLED", cancelledAt: now, cancelReason: "Payment rejected" },
      });
    }

    return rejected;
  });
};

// The Razorpay link of a payment, if it has one (gatewayOrderId plink_...).
export const findPaymentGatewayLink = (paymentId: string) =>
  prisma.subscriptionPayment.findFirst({
    where: { id: paymentId, gatewayOrderId: { startsWith: "plink_" } },
    select: { id: true, gatewayOrderId: true },
  });
