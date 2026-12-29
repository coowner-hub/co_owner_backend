import { createHash, randomBytes, randomUUID } from "node:crypto";

import logger from "../config/logger.js";
import prisma from "../config/db.js";
import { generateAccessToken } from "../utils/jwt.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { cancelPaymentLinkFor, retireAutopay } from "./razorpay-billing.service.js";

// Sensitive tenant actions (super admin "danger zone"):
// - View as tenant: a 15-minute, read-only session as the tenant's owner.
// - Export data: everything stored for the tenant, as JSON.
// - Delete: closes the tenant for good. Rows are kept (invoices are tax
//   records) but the tenant and its staff are disabled and their e-mails and
//   phones freed, every open subscription is cancelled and sessions revoked.

const IMPERSONATION_MINUTES = 15;

const getTenantOrThrow = async (adminId: string) => {
  const tenant = await prisma.user.findFirst({
    where: { id: adminId, role: "ADMIN", deletedAt: null },
    select: { id: true, name: true, email: true, status: true, adminProfile: { select: { businessName: true } } },
  });
  if (!tenant) throw new NotFoundError("Tenant not found");
  return tenant;
};

// ---- View as tenant ----

export const startImpersonation = async (
  adminId: string,
  reason: string,
  staff: { id: string; ipAddress?: string; userAgent?: string }
) => {
  const tenant = await getTenantOrThrow(adminId);
  if (tenant.status !== "ACTIVE") throw new ConflictError("The tenant is not active");

  const sessionId = randomUUID();
  const expiresAt = new Date(Date.now() + IMPERSONATION_MINUTES * 60 * 1000);

  const staffMember = await prisma.user.findUniqueOrThrow({ where: { id: staff.id }, select: { name: true } });

  const impersonation = await prisma.$transaction(async (tx) => {
    // A session row, so `authenticate` accepts the token and ending it revokes it.
    // The tenant sees it in their device list.
    await tx.refreshToken.create({
      data: {
        id: sessionId,
        userId: tenant.id,
        tokenHash: createHash("sha256").update(randomBytes(32)).digest("hex"),
        userAgent: `Koowner support (view only): ${staffMember.name}`.slice(0, 500),
        ipAddress: staff.ipAddress,
        expiresAt,
      },
    });

    return tx.impersonationSession.create({
      data: {
        staffId: staff.id,
        adminId: tenant.id,
        reason,
        sessionId,
        expiresAt,
        ipAddress: staff.ipAddress,
        userAgent: staff.userAgent,
      },
    });
  });

  const accessToken = generateAccessToken({
    userId: tenant.id,
    email: tenant.email,
    role: "ADMIN",
    sessionId,
    impersonatorId: staff.id,
  });

  return {
    tenant,
    impersonation: { id: impersonation.id, reason, expiresAt, readOnly: true },
    accessToken,
    tokenType: "Bearer",
    expiresIn: IMPERSONATION_MINUTES * 60,
  };
};

export const endImpersonation = async (impersonationId: string) => {
  const impersonation = await prisma.impersonationSession.findUnique({ where: { id: impersonationId } });
  if (!impersonation) throw new NotFoundError("Session not found");
  if (impersonation.endedAt) throw new ConflictError("This session has already ended");

  const now = new Date();
  await prisma.$transaction([
    prisma.refreshToken.updateMany({ where: { id: impersonation.sessionId, revokedAt: null }, data: { revokedAt: now } }),
    prisma.impersonationSession.update({ where: { id: impersonation.id }, data: { endedAt: now } }),
  ]);

  return { ...impersonation, endedAt: now };
};

export const listImpersonations = async (adminId: string) => {
  await getTenantOrThrow(adminId);
  const now = new Date();
  const rows = await prisma.impersonationSession.findMany({
    where: { adminId },
    select: {
      id: true,
      reason: true,
      expiresAt: true,
      endedAt: true,
      ipAddress: true,
      createdAt: true,
      staff: { select: { id: true, name: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return rows.map((row) => ({ ...row, active: !row.endedAt && row.expiresAt > now }));
};

// ---- Export ----

const userExportSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  status: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

export const exportTenantData = async (adminId: string) => {
  const tenant = await getTenantOrThrow(adminId);
  const branchWhere = { adminId };
  const branchIds = (await prisma.branch.findMany({ where: branchWhere, select: { id: true } })).map((b) => b.id);
  const inBranches = { branchId: { in: branchIds } };

  const [
    owner,
    branches,
    subscriptions,
    invoices,
    autopay,
    customers,
    employees,
    staffUsers,
    serviceCategories,
    services,
    products,
    stockMovements,
    appointments,
    sales,
    expenses,
    taxes,
    taxRequests,
    tickets,
    messages,
  ] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: adminId },
      select: { ...userExportSelect, adminProfile: { include: { industry: { select: { code: true, name: true } } } } },
    }),
    prisma.branch.findMany({ where: branchWhere }),
    prisma.subscription.findMany({
      where: inBranches,
      include: { plan: { select: { code: true, name: true } }, payments: { include: { refunds: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.invoice.findMany({ where: { adminId }, orderBy: { issuedAt: "asc" } }),
    prisma.autopayMandate.findMany({ where: inBranches }),
    prisma.customer.findMany({ where: { adminId } }),
    prisma.employee.findMany({
      where: inBranches,
      include: { shifts: true, attendances: true, leaveRequests: true, salaryRecords: true },
    }),
    prisma.user.findMany({
      where: {
        OR: [{ managedBranch: { is: { adminId } } }, { employeeProfile: { is: { branch: { adminId } } } }],
      },
      select: userExportSelect,
    }),
    prisma.serviceCategory.findMany({ where: inBranches }),
    prisma.service.findMany({ where: inBranches }),
    prisma.product.findMany({ where: inBranches }),
    prisma.stockMovement.findMany({ where: inBranches }),
    prisma.appointment.findMany({ where: inBranches, include: { services: true } }),
    prisma.sale.findMany({ where: inBranches, include: { items: true, payments: true } }),
    prisma.expense.findMany({ where: inBranches }),
    prisma.branchTax.findMany({ where: inBranches }),
    prisma.taxChangeRequest.findMany({ where: inBranches }),
    prisma.supportTicket.findMany({
      where: { adminId },
      include: { messages: { where: { isInternal: false }, select: { body: true, createdAt: true, authorId: true } } },
    }),
    prisma.messageLog.findMany({
      where: { adminId },
      select: { templateName: true, purpose: true, recipient: true, status: true, createdAt: true, sentAt: true, deliveredAt: true },
    }),
  ]);

  const data = {
    format: "koowner-tenant-export",
    version: 1,
    exportedAt: new Date().toISOString(),
    tenant: owner,
    branches,
    staffUsers,
    billing: { subscriptions, invoices, autopay },
    customers,
    employees,
    catalogue: { serviceCategories, services, products, stockMovements },
    appointments,
    sales,
    expenses,
    taxes: { branchTaxes: taxes, changeRequests: taxRequests },
    supportTickets: tickets,
    whatsappMessages: messages,
  };

  const counts = {
    branches: branches.length,
    customers: customers.length,
    employees: employees.length,
    sales: sales.length,
    appointments: appointments.length,
    subscriptions: subscriptions.length,
    invoices: invoices.length,
    tickets: tickets.length,
  };

  return { tenant, data, counts };
};

// ---- Delete ----

const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

const freedEmail = (userId: string) => `deleted+${userId}@deleted.koowner.invalid`;

export const deleteTenant = async (adminId: string, body: { confirmBusinessName: string; reason: string }) => {
  const tenant = await getTenantOrThrow(adminId);
  const businessName = tenant.adminProfile?.businessName ?? tenant.name;

  if (normalize(body.confirmBusinessName) !== normalize(businessName)) {
    throw new BadRequestError(`Type the business name exactly ("${businessName}") to confirm`);
  }

  const branches = await prisma.branch.findMany({ where: { adminId, deletedAt: null }, select: { id: true } });
  const branchIds = branches.map((branch) => branch.id);

  // Outside the transaction: these call Razorpay.
  const autopay = await Promise.all(branchIds.map((id) => retireAutopay(id, "Tenant deleted")));
  const links = await prisma.subscriptionPayment.findMany({
    where: { status: "PENDING", gatewayOrderId: { startsWith: "plink_" }, subscription: { branchId: { in: branchIds } } },
    select: { id: true, gatewayOrderId: true },
  });
  await Promise.all(links.map(cancelPaymentLinkFor));

  const now = new Date();
  const reason = `Tenant deleted: ${body.reason}`.slice(0, 300);

  const result = await prisma.$transaction(async (tx) => {
    const inBranches = { branchId: { in: branchIds } };

    // Running periods end now (so MRR and churn see them stop); later ones are cancelled.
    const running = await tx.subscription.updateMany({
      where: { ...inBranches, status: { in: ["ACTIVE", "TRIAL", "PAST_DUE"] }, startsAt: { lte: now } },
      data: { status: "CANCELLED", cancelledAt: now, cancelReason: reason, endsAt: now, graceEndsAt: null, autoRenew: false },
    });
    const later = await tx.subscription.updateMany({
      where: { ...inBranches, status: { in: ["ACTIVE", "PENDING"] } },
      data: { status: "CANCELLED", cancelledAt: now, cancelReason: reason, autoRenew: false },
    });
    const payments = await tx.subscriptionPayment.updateMany({
      where: { status: "PENDING", subscription: inBranches },
      data: { status: "FAILED", notes: reason },
    });

    const staff = await tx.user.findMany({
      where: {
        deletedAt: null,
        OR: [{ managedBranch: { is: { adminId } } }, { employeeProfile: { is: { branch: { adminId } } } }],
      },
      select: { id: true },
    });
    const userIds = [adminId, ...staff.map((user) => user.id)];

    const sessions = await tx.refreshToken.updateMany({
      where: { userId: { in: userIds }, revokedAt: null },
      data: { revokedAt: now },
    });

    // Free the e-mail and phone so the person can be added again later.
    for (const id of userIds) {
      await tx.user.update({
        where: { id },
        data: { status: "DISABLED", statusReason: reason, deletedAt: now, email: freedEmail(id), phone: null },
      });
    }

    await tx.branch.updateMany({ where: { id: { in: branchIds } }, data: { status: "SUSPENDED", deletedAt: now } });
    await tx.employee.updateMany({ where: { ...inBranches, deletedAt: null }, data: { deletedAt: now, status: "TERMINATED" } });

    const tickets = await tx.supportTicket.updateMany({
      where: { adminId, status: { not: "CLOSED" } },
      data: { status: "CLOSED", closedAt: now },
    });
    await tx.impersonationSession.updateMany({ where: { adminId, endedAt: null }, data: { endedAt: now } });
    const campaigns = await tx.marketingCampaign.updateMany({
      where: { adminId, status: { in: ["DRAFT", "PENDING_REVIEW", "REJECTED", "AWAITING_PAYMENT", "SCHEDULED", "SENDING"] } },
      data: { status: "CANCELLED", cancelledAt: now, cancelReason: "Tenant deleted" },
    });

    return {
      branches: branchIds.length,
      staffAccounts: staff.length,
      subscriptionsCancelled: running.count + later.count,
      pendingPaymentsClosed: payments.count,
      sessionsRevoked: sessions.count,
      ticketsClosed: tickets.count,
      campaignsCancelled: campaigns.count,
    };
  });

  const autopayIssues = autopay.filter((item) => item && !item.cancelled);
  if (autopayIssues.length) logger.error({ adminId, autopayIssues }, "Tenant deleted but some autopay mandates were not cancelled");

  return {
    tenant: { id: tenant.id, name: tenant.name, businessName, email: tenant.email },
    deletedAt: now,
    ...result,
    autopayCancelled: autopay.filter((item) => item?.cancelled).length,
    autopayNeedsAttention: autopayIssues.map((item) => item!.mandateId),
  };
};
