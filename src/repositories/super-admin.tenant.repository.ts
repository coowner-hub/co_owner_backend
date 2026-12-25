import prisma from "../config/db.js";
import { UserRole } from "../constants/roles.js";
import type { Prisma } from "../../generated/prisma/client.js";
import type { TenantExportQuery, TenantListQuery } from "../schemas/super-admin.tenant.schema.js";
import { industrySummarySelect } from "./industry.repository.js";
import { accessSubscriptionWhere, inGraceWhere, liveSubscriptionWhere } from "./subscription.repository.js";
import { PAID_PAYMENT_STATUSES } from "./invoice.repository.js";

// ---- Filters ----

const notDeletedBranch = { deletedAt: null } satisfies Prisma.BranchWhereInput;

export const buildTenantWhere = (query: TenantExportQuery, now: Date): Prisma.UserWhereInput => {
  const and: Prisma.UserWhereInput[] = [{ role: UserRole.ADMIN, deletedAt: null }];
  const live = liveSubscriptionWhere(now);

  if (query.search) {
    const contains = { contains: query.search, mode: "insensitive" as const };
    and.push({
      OR: [
        { name: contains },
        { email: contains },
        { phone: contains },
        { adminProfile: { is: { businessName: contains } } },
      ],
    });
  }

  if (query.status) and.push({ status: query.status });

  if (query.industry) and.push({ adminProfile: { is: { industry: { code: query.industry } } } });

  if (query.city) {
    const contains = { contains: query.city, mode: "insensitive" as const };
    and.push({
      OR: [
        { adminProfile: { is: { city: contains } } },
        { ownedBranches: { some: { ...notDeletedBranch, city: contains } } },
      ],
    });
  }

  if (query.planCode) {
    and.push({
      ownedBranches: {
        some: { ...notDeletedBranch, subscriptions: { some: { ...live, plan: { code: query.planCode } } } },
      },
    });
  }

  if (query.createdFrom || query.createdTo) {
    and.push({
      createdAt: {
        ...(query.createdFrom && { gte: query.createdFrom }),
        ...(query.createdTo && { lte: query.createdTo }),
      },
    });
  }

  switch (query.subscription) {
    case "PAID":
      and.push({
        ownedBranches: {
          some: {
            ...notDeletedBranch,
            subscriptions: { some: { ...live, status: "ACTIVE", billingCycle: { not: "TRIAL" } } },
          },
        },
      });
      break;
    case "TRIAL":
      and.push({
        ownedBranches: { some: { ...notDeletedBranch, subscriptions: { some: { ...live, status: "TRIAL" } } } },
      });
      break;
    case "PENDING_PAYMENT":
      and.push({
        ownedBranches: {
          some: { ...notDeletedBranch, subscriptions: { some: { payments: { some: { status: "PENDING" } } } } },
        },
      });
      break;
    case "PAST_DUE":
      and.push({
        ownedBranches: { some: { ...notDeletedBranch, subscriptions: { some: inGraceWhere(now) } } },
      });
      break;
    case "EXPIRED":
      and.push({
        ownedBranches: { none: { ...notDeletedBranch, subscriptions: { some: accessSubscriptionWhere(now) } } },
      });
      break;
  }

  return { AND: and };
};

// ---- List rows ----

const tenantRowSelect = (now: Date) =>
  ({
    id: true,
    name: true,
    email: true,
    phone: true,
    status: true,
    statusReason: true,
    mustChangePassword: true,
    lastLoginAt: true,
    lastActiveAt: true,
    createdAt: true,
    adminProfile: {
      select: {
        businessName: true,
        city: true,
        state: true,
        gstin: true,
        industry: { select: industrySummarySelect },
      },
    },
    ownedBranches: {
      where: notDeletedBranch,
      select: {
        id: true,
        status: true,
        subscriptions: {
          where: {
            OR: [liveSubscriptionWhere(now), inGraceWhere(now), { payments: { some: { status: "PENDING" } } }],
          },
          select: {
            status: true,
            billingCycle: true,
            pricePaid: true,
            startsAt: true,
            endsAt: true,
            graceEndsAt: true,
            plan: { select: { code: true, name: true } },
            payments: { where: { status: "PENDING" }, select: { id: true } },
          },
        },
      },
    },
  }) satisfies Prisma.UserSelect;

export type TenantRowRecord = Prisma.UserGetPayload<{ select: ReturnType<typeof tenantRowSelect> }>;

const tenantOrderBy = (query: TenantListQuery): Prisma.UserOrderByWithRelationInput[] => {
  const sort = (query.sortOrder ?? "DESC") === "ASC" ? "asc" : "desc";

  switch (query.sortBy) {
    case "name":
      return [{ name: sort }, { id: "asc" }];
    case "businessName":
      return [{ adminProfile: { businessName: sort } }, { id: "asc" }];
    case "lastActiveAt":
      return [{ lastActiveAt: { sort, nulls: "last" } }, { id: "asc" }];
    default:
      return [{ createdAt: sort }, { id: "asc" }];
  }
};

export const findTenantPage = async (query: TenantListQuery, skip: number, take: number, now: Date) => {
  const where = buildTenantWhere(query, now);

  const [rows, total] = await prisma.$transaction([
    prisma.user.findMany({ where, select: tenantRowSelect(now), orderBy: tenantOrderBy(query), skip, take }),
    prisma.user.count({ where }),
  ]);

  return { rows, total };
};

export const findTenantsForExport = async (query: TenantExportQuery, take: number, now: Date) => {
  return prisma.user.findMany({
    where: buildTenantWhere(query, now),
    select: tenantRowSelect(now),
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take,
  });
};

export const countTenantsWhere = (where: Prisma.UserWhereInput) => prisma.user.count({ where });

// ---- Detail ----

const branchCardSelect = (now: Date) =>
  ({
    id: true,
    name: true,
    code: true,
    city: true,
    state: true,
    phone: true,
    status: true,
    createdAt: true,
    manager: { select: { id: true, name: true, email: true, phone: true, status: true } },
    _count: { select: { employees: true } },
    subscriptions: {
      where: {
        OR: [
          liveSubscriptionWhere(now),
          { status: "ACTIVE", startsAt: { gt: now } },
          { status: "PENDING" },
          { status: "PAST_DUE" },
        ],
      },
      orderBy: { startsAt: "asc" },
      select: {
        id: true,
        status: true,
        billingCycle: true,
        changeType: true,
        pricePaid: true,
        startsAt: true,
        endsAt: true,
        cancelAtPeriodEnd: true,
        graceEndsAt: true,
        scheduledBillingCycle: true,
        plan: { select: { id: true, code: true, name: true, currency: true } },
        scheduledPlan: { select: { id: true, code: true, name: true } },
        payments: {
          where: { status: "PENDING" },
          select: { id: true, amount: true, method: true, createdAt: true },
        },
      },
    },
  }) satisfies Prisma.BranchSelect;

export type BranchCardRecord = Prisma.BranchGetPayload<{ select: ReturnType<typeof branchCardSelect> }>;

export const findTenantBranches = async (adminId: string, now: Date) => {
  return prisma.branch.findMany({
    where: { adminId, ...notDeletedBranch },
    select: branchCardSelect(now),
    orderBy: { createdAt: "asc" },
  });
};

export const findTenantById = async (adminId: string) => {
  return prisma.user.findFirst({
    where: { id: adminId, role: UserRole.ADMIN, deletedAt: null },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      status: true,
      statusReason: true,
      mustChangePassword: true,
      lastLoginAt: true,
      lastActiveAt: true,
      createdAt: true,
      updatedAt: true,
      createdBy: { select: { id: true, name: true } },
      adminProfile: {
        select: {
          businessName: true,
          gstin: true,
          panNumber: true,
          address: true,
          city: true,
          state: true,
          notes: true,
          industry: { select: industrySummarySelect },
        },
      },
      featureOverrides: {
        select: {
          enabled: true,
          reason: true,
          updatedAt: true,
          flag: { select: { id: true, key: true, name: true } },
        },
      },
      _count: { select: { tenantNotes: true } },
    },
  });
};

export const sumTenantPaidAmount = async (adminId: string) => {
  // Net of refunds.
  const result = await prisma.subscriptionPayment.aggregate({
    where: { status: { in: [...PAID_PAYMENT_STATUSES] }, subscription: { branch: { adminId } } },
    _sum: { amount: true, refundedAmount: true },
  });

  return result._sum.amount?.sub(result._sum.refundedAmount ?? 0) ?? null;
};

export const tenantHasUsedTrial = async (adminId: string) =>
  (await prisma.subscription.count({ where: { billingCycle: "TRIAL", branch: { adminId } } })) > 0;

// ---- Branch detail ----

export const findTenantBranchDetail = async (branchId: string, now: Date) => {
  return prisma.branch.findFirst({
    where: { id: branchId, ...notDeletedBranch, admin: { deletedAt: null } },
    select: {
      ...branchCardSelect(now),
      addressLine: true,
      area: true,
      pincode: true,
      country: true,
      email: true,
      gstin: true,
      timezone: true,
      latitude: true,
      longitude: true,
      updatedAt: true,
      admin: {
        select: {
          id: true,
          name: true,
          email: true,
          status: true,
          adminProfile: { select: { businessName: true } },
        },
      },
      _count: {
        select: { employees: true, services: true, products: true, appointments: true, sales: true },
      },
    },
  });
};

// Every subscription row of a branch, newest first, with its payments.
export const findBranchSubscriptionHistory = async (branchId: string) => {
  return prisma.subscription.findMany({
    where: { branchId },
    orderBy: [{ createdAt: "desc" }],
    select: {
      id: true,
      status: true,
      billingCycle: true,
      changeType: true,
      pricePaid: true,
      prorationCredit: true,
      startsAt: true,
      endsAt: true,
      cancelledAt: true,
      cancelReason: true,
      cancelAtPeriodEnd: true,
      previousSubscriptionId: true,
      createdAt: true,
      plan: { select: { id: true, code: true, name: true } },
      scheduledPlan: { select: { id: true, code: true, name: true } },
      scheduledBillingCycle: true,
      createdBy: { select: { id: true, name: true } },
      payments: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          amount: true,
          currency: true,
          method: true,
          status: true,
          referenceNo: true,
          paidAt: true,
          createdAt: true,
        },
      },
    },
  });
};

// ---- Status ----

// Suspending a tenant blocks its owner, managers and employees: their
// sessions are revoked here and `authenticate` rejects them while the tenant
// is suspended. Branch statuses are left alone, so activation restores
// everything exactly as it was.
export const setTenantStatus = async (
  adminId: string,
  status: "ACTIVE" | "SUSPENDED",
  reason: string
) => {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: adminId },
      data: { status, statusReason: reason },
      select: { id: true, name: true, status: true, statusReason: true, updatedAt: true },
    });

    let revokedSessions = 0;

    if (status === "SUSPENDED") {
      const branchFilter = { adminId, ...notDeletedBranch };
      const { count } = await tx.refreshToken.updateMany({
        where: {
          revokedAt: null,
          user: {
            OR: [
              { id: adminId },
              { managedBranch: { is: branchFilter } },
              { employeeProfile: { is: { branch: branchFilter } } },
            ],
          },
        },
        data: { revokedAt: new Date() },
      });
      revokedSessions = count;
    }

    return { tenant: updated, revokedSessions };
  });
};

export const setTenantPassword = async (adminId: string, passwordHash: string) => {
  return prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: adminId },
      data: { passwordHash, mustChangePassword: true },
    });

    const { count } = await tx.refreshToken.updateMany({
      where: { userId: adminId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    return count;
  });
};

// ---- Notes ----

const noteSelect = {
  id: true,
  body: true,
  createdAt: true,
  author: { select: { id: true, name: true, platformRole: true } },
} satisfies Prisma.TenantNoteSelect;

export const findTenantNotes = async (adminId: string, skip: number, take: number) => {
  const where = { adminId };
  const [notes, total] = await prisma.$transaction([
    prisma.tenantNote.findMany({ where, select: noteSelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take }),
    prisma.tenantNote.count({ where }),
  ]);

  return { notes, total };
};

export const createTenantNote = async (adminId: string, authorId: string, body: string) => {
  return prisma.tenantNote.create({ data: { adminId, authorId, body }, select: noteSelect });
};

// ---- Cities (filter dropdown) ----

// Every (tenant, city) pair: the tenant's profile city and its branches'
// cities. Same sources as the `city` filter in buildTenantWhere.
export const findTenantCityRows = async () => {
  const tenant = { role: UserRole.ADMIN, deletedAt: null } satisfies Prisma.UserWhereInput;

  const [profiles, branches] = await prisma.$transaction([
    prisma.adminProfile.findMany({
      where: { user: tenant, city: { not: null } },
      select: { userId: true, city: true, state: true },
    }),
    prisma.branch.findMany({
      where: { ...notDeletedBranch, admin: tenant, city: { not: null } },
      select: { adminId: true, city: true, state: true },
    }),
  ]);

  return [
    ...profiles.map((row) => ({ adminId: row.userId, city: row.city, state: row.state })),
    ...branches.map((row) => ({ adminId: row.adminId, city: row.city, state: row.state })),
  ];
};

// ---- Payments ----

export const findTenantPayments = async (
  adminId: string,
  status: "PENDING" | "SUCCESS" | "FAILED" | "REFUNDED" | "PARTIALLY_REFUNDED" | undefined,
  skip: number,
  take: number
) => {
  const where: Prisma.SubscriptionPaymentWhereInput = {
    subscription: { branch: { adminId } },
    ...(status && { status }),
  };

  const [payments, total] = await prisma.$transaction([
    prisma.subscriptionPayment.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take,
      select: {
        id: true,
        amount: true,
        taxableAmount: true,
        taxAmount: true,
        refundedAmount: true,
        currency: true,
        method: true,
        status: true,
        invoiceNumber: true,
        invoice: { select: { id: true } },
        referenceNo: true,
        notes: true,
        paidAt: true,
        verifiedAt: true,
        createdAt: true,
        recordedBy: { select: { id: true, name: true } },
        verifiedBy: { select: { id: true, name: true } },
        subscription: {
          select: {
            id: true,
            billingCycle: true,
            changeType: true,
            status: true,
            startsAt: true, // period this payment covers
            endsAt: true,
            graceEndsAt: true,
            plan: { select: { code: true, name: true } },
            branch: { select: { id: true, name: true, code: true } },
          },
        },
      },
    }),
    prisma.subscriptionPayment.count({ where }),
  ]);

  return { payments, total };
};

// ---- Branch status ----

export const setBranchStatus = async (branchId: string, status: "ACTIVE" | "INACTIVE" | "SUSPENDED") => {
  return prisma.branch.update({
    where: { id: branchId },
    data: { status },
    select: { id: true, adminId: true, name: true, code: true, status: true, updatedAt: true },
  });
};

// Rows that let the branch work now (running period, trial or grace).
export const countLiveSubscriptions = (branchId: string, now: Date) =>
  prisma.subscription.count({ where: { branchId, ...accessSubscriptionWhere(now) } });
