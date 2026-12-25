import { randomInt } from "node:crypto";

import { Prisma } from "../../generated/prisma/client.js";
import {
  buildTenantWhere,
  countLiveSubscriptions,
  countTenantsWhere,
  createTenantNote,
  findBranchSubscriptionHistory,
  findTenantBranchDetail,
  findTenantBranches,
  findTenantById,
  findTenantCityRows,
  findTenantNotes,
  findTenantPage,
  findTenantPayments,
  findTenantsForExport,
  setBranchStatus,
  setTenantPassword,
  setTenantStatus,
  sumTenantPaidAmount,
  tenantHasUsedTrial,
  type BranchCardRecord,
  type TenantRowRecord,
} from "../repositories/super-admin.tenant.repository.js";
import { monthlyEquivalent } from "../repositories/subscription.repository.js";
import type {
  ResetTenantPasswordBody,
  TenantExportQuery,
  TenantListQuery,
  TenantPageQuery,
  TenantCitiesQuery,
  TenantPaymentsQuery,
} from "../schemas/super-admin.tenant.schema.js";
import { getPagination, getPaginationMeta } from "../utils/pagination.js";
import { hashPassword } from "../utils/password.js";
import { toCsv } from "../utils/csv.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";

const ZERO = new Prisma.Decimal(0);

type SubscriptionLike = {
  status: string;
  billingCycle: "MONTHLY" | "YEARLY" | "TRIAL";
  pricePaid: Prisma.Decimal;
  startsAt: Date;
  endsAt: Date;
};

const isLive = (s: SubscriptionLike, now: Date) =>
  (s.status === "ACTIVE" || s.status === "TRIAL") && s.startsAt <= now && s.endsAt > now;

const money = (value: Prisma.Decimal) => value.toDecimalPlaces(2).toFixed(2);

// ---- List ----

const summarizeTenantRow = (tenant: TenantRowRecord, now: Date) => {
  let mrr = ZERO;
  let paid = false;
  let trial = false;
  let trialEndsAt: Date | null = null;
  let pendingPayments = 0;
  let pastDueBranches = 0;
  const plans = new Map<string, string>();

  for (const branch of tenant.ownedBranches) {
    for (const subscription of branch.subscriptions) {
      pendingPayments += subscription.payments.length;

      if (subscription.status === "PAST_DUE") {
        pastDueBranches++;
        plans.set(subscription.plan.code, subscription.plan.name);
        continue;
      }

      if (!isLive(subscription, now)) continue;

      plans.set(subscription.plan.code, subscription.plan.name);

      if (subscription.billingCycle === "TRIAL") {
        trial = true;
        if (!trialEndsAt || subscription.endsAt < trialEndsAt) trialEndsAt = subscription.endsAt;
      } else {
        paid = true;
        mrr = mrr.add(monthlyEquivalent(subscription.pricePaid, subscription.billingCycle));
      }
    }
  }

  return {
    id: tenant.id,
    name: tenant.name,
    email: tenant.email,
    phone: tenant.phone,
    status: tenant.status,
    statusReason: tenant.statusReason,
    mustChangePassword: tenant.mustChangePassword,
    lastLoginAt: tenant.lastLoginAt,
    lastActiveAt: tenant.lastActiveAt,
    createdAt: tenant.createdAt,
    businessName: tenant.adminProfile?.businessName ?? null,
    businessType: tenant.adminProfile?.industry.code ?? null,
    industry: tenant.adminProfile?.industry ?? null,
    city: tenant.adminProfile?.city ?? null,
    state: tenant.adminProfile?.state ?? null,
    branchCount: tenant.ownedBranches.length,
    activeBranchCount: tenant.ownedBranches.filter((branch) => branch.status === "ACTIVE").length,
    subscriptionState: paid
      ? "PAID"
      : trial
        ? "TRIAL"
        : pastDueBranches > 0
          ? "PAST_DUE"
          : pendingPayments > 0
            ? "PENDING_PAYMENT"
            : "EXPIRED",
    pastDueBranches,
    plans: [...plans].map(([code, name]) => ({ code, name })),
    mrr: money(mrr), // monthly recurring revenue: yearly plans count as price / 12
    trialEndsAt,
    pendingPayments,
  };
};

export const listTenants = async (query: TenantListQuery) => {
  const now = new Date();
  const { page, limit, skip } = getPagination(query);
  const { rows, total } = await findTenantPage(query, skip, limit, now);

  return {
    items: rows.map((row) => summarizeTenantRow(row, now)),
    meta: getPaginationMeta(total, page, limit),
  };
};

// Counts for the list tabs. Not affected by the list filters.
// Cities for the tenant-list filter dropdown. Spellings that differ only in
// case or spacing ("hyderabad", "Hyderabad ") are one city, shown with its
// most common spelling. tenantCount counts each tenant once per city.
export const listTenantCities = async (query: TenantCitiesQuery) => {
  const rows = await findTenantCityRows();
  const groups = new Map<string, { spellings: Map<string, number>; states: Map<string, number>; tenants: Set<string> }>();
  const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  const mostCommon = (map: Map<string, number>) =>
    [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;

  for (const row of rows) {
    const city = row.city?.trim().replace(/\s+/g, " ");
    if (!city) continue;

    const key = city.toLowerCase();
    const group = groups.get(key) ?? { spellings: new Map(), states: new Map(), tenants: new Set<string>() };
    bump(group.spellings, city);
    const state = row.state?.trim().replace(/\s+/g, " ");
    if (state) bump(group.states, state);
    group.tenants.add(row.adminId);
    groups.set(key, group);
  }

  const search = query.search?.toLowerCase();

  return [...groups.entries()]
    .filter(([key]) => !search || key.includes(search))
    .map(([, group]) => ({
      city: mostCommon(group.spellings) as string,
      state: mostCommon(group.states),
      tenantCount: group.tenants.size,
    }))
    .sort((a, b) => b.tenantCount - a.tenantCount || a.city.localeCompare(b.city));
};

export const getTenantSummary = async () => {
  const now = new Date();
  const where = (filter: TenantExportQuery) => buildTenantWhere(filter, now);

  const [total, active, suspended, paid, trial, pendingPayment, pastDue, expired] = await Promise.all([
    countTenantsWhere(where({})),
    countTenantsWhere(where({ status: "ACTIVE" })),
    countTenantsWhere(where({ status: "SUSPENDED" })),
    countTenantsWhere(where({ subscription: "PAID" })),
    countTenantsWhere(where({ subscription: "TRIAL" })),
    countTenantsWhere(where({ subscription: "PENDING_PAYMENT" })),
    countTenantsWhere(where({ subscription: "PAST_DUE" })),
    countTenantsWhere(where({ subscription: "EXPIRED" })),
  ]);

  return { total, active, suspended, paid, trial, pendingPayment, pastDue, expired };
};

export const MAX_TENANT_EXPORT_ROWS = 10_000;

export const exportTenantsCsv = async (query: TenantExportQuery) => {
  const now = new Date();
  const rows = (await findTenantsForExport(query, MAX_TENANT_EXPORT_ROWS, now)).map((row) =>
    summarizeTenantRow(row, now)
  );

  const csv = toCsv(
    [
      "Owner",
      "Business",
      "Email",
      "Phone",
      "Industry",
      "City",
      "Status",
      "Subscription",
      "Plans",
      "Branches",
      "Active branches",
      "MRR",
      "Trial ends",
      "Pending payments",
      "Created",
      "Last active",
    ],
    rows.map((row) => [
      row.name,
      row.businessName,
      row.email,
      row.phone,
      row.industry?.name,
      row.city,
      row.status,
      row.subscriptionState,
      row.plans.map((plan) => plan.name).join("; "),
      row.branchCount,
      row.activeBranchCount,
      row.mrr,
      row.trialEndsAt,
      row.pendingPayments,
      row.createdAt,
      row.lastActiveAt,
    ])
  );

  return { csv, rowCount: rows.length };
};

// ---- Detail ----

const getTenantOrThrow = async (adminId: string) => {
  const tenant = await findTenantById(adminId);

  if (!tenant) throw new NotFoundError("Tenant not found");

  return tenant;
};

// A branch with its subscription split into current / upcoming / pending.
const formatBranchCard = (branch: BranchCardRecord, now: Date) => {
  const { subscriptions, _count, ...rest } = branch;
  const current = subscriptions.find((s) => isLive(s, now)) ?? null;
  const upcoming = subscriptions.find((s) => s.status === "ACTIVE" && s.startsAt > now) ?? null;
  const pending = subscriptions.find((s) => s.status === "PENDING") ?? null;
  const pastDue = subscriptions.find((s) => s.status === "PAST_DUE") ?? null;

  return {
    ...rest,
    employeeCount: _count.employees,
    subscription: {
      current,
      upcoming,
      pending,
      pastDue, // period ended unpaid; the branch works until pastDue.graceEndsAt
      mrr: current && current.billingCycle !== "TRIAL"
        ? money(monthlyEquivalent(current.pricePaid, current.billingCycle))
        : "0.00",
    },
  };
};

export const listTenantBranches = async (adminId: string) => {
  await getTenantOrThrow(adminId);
  const now = new Date();
  return (await findTenantBranches(adminId, now)).map((branch) => formatBranchCard(branch, now));
};

export const getTenantDetail = async (adminId: string) => {
  const now = new Date();
  const [tenant, branches, lifetimePaid, trialUsed] = await Promise.all([
    getTenantOrThrow(adminId),
    findTenantBranches(adminId, now),
    sumTenantPaidAmount(adminId),
    tenantHasUsedTrial(adminId),
  ]);

  const cards = branches.map((branch) => formatBranchCard(branch, now));
  const mrr = cards.reduce((sum, card) => sum.add(card.subscription.mrr), ZERO);
  const { adminProfile, _count, ...owner } = tenant;

  return {
    ...owner,
    businessName: adminProfile?.businessName ?? null,
    businessType: adminProfile?.industry.code ?? null,
    profile: adminProfile,
    noteCount: _count.tenantNotes,
    trialUsed,
    totals: {
      branches: cards.length,
      activeBranches: cards.filter((card) => card.status === "ACTIVE").length,
      mrr: money(mrr),
      lifetimePaid: money(lifetimePaid ?? ZERO),
      pendingPayments: cards.reduce((sum, card) => sum + (card.subscription.pending?.payments.length ?? 0), 0),
    },
    branches: cards,
  };
};

// ---- Status ----

export const suspendTenant = async (adminId: string, reason: string) => {
  const tenant = await getTenantOrThrow(adminId);

  if (tenant.status === "SUSPENDED") throw new ConflictError("Tenant is already suspended");

  return setTenantStatus(adminId, "SUSPENDED", reason);
};

export const activateTenant = async (adminId: string, reason: string) => {
  const tenant = await getTenantOrThrow(adminId);

  if (tenant.status === "ACTIVE") throw new ConflictError("Tenant is already active");

  return setTenantStatus(adminId, "ACTIVE", reason);
};

// ---- Password ----

const PASSWORD_SETS = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnpqrstuvwxyz", "23456789", "@#$%&*!?"];

// 12 characters, at least one of each kind, no look-alikes (0/O, 1/l/I).
const generateTemporaryPassword = () => {
  const all = PASSWORD_SETS.join("");
  const chars = PASSWORD_SETS.map((set) => set[randomInt(set.length)]!);

  while (chars.length < 12) chars.push(all[randomInt(all.length)]!);

  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }

  return chars.join("");
};

// Returns the temporary password once; it is never stored or logged in clear.
export const resetTenantPassword = async (adminId: string, body: ResetTenantPasswordBody) => {
  const tenant = await getTenantOrThrow(adminId);
  const temporaryPassword = body.temporaryPassword ?? generateTemporaryPassword();
  const revokedSessions = await setTenantPassword(adminId, await hashPassword(temporaryPassword));

  return {
    tenant: { id: tenant.id, name: tenant.name, email: tenant.email },
    temporaryPassword,
    generated: body.temporaryPassword === undefined,
    mustChangePassword: true,
    revokedSessions,
  };
};

// ---- Notes ----

export const listTenantNotes = async (adminId: string, query: TenantPageQuery) => {
  await getTenantOrThrow(adminId);
  const { page, limit, skip } = getPagination(query);
  const { notes, total } = await findTenantNotes(adminId, skip, limit);

  return { items: notes, meta: getPaginationMeta(total, page, limit) };
};

export const addTenantNote = async (adminId: string, authorId: string, body: string) => {
  const tenant = await getTenantOrThrow(adminId);
  const note = await createTenantNote(adminId, authorId, body);
  return { tenant, note };
};

// ---- Payments ----

export const listTenantPayments = async (adminId: string, query: TenantPaymentsQuery) => {
  await getTenantOrThrow(adminId);
  const { page, limit, skip } = getPagination(query);
  const { payments, total } = await findTenantPayments(adminId, query.status, skip, limit);

  return { items: payments, meta: getPaginationMeta(total, page, limit) };
};

export const assertTenantExists = async (adminId: string) => {
  await getTenantOrThrow(adminId);
};

// ---- Branches ----

const getBranchDetailOrThrow = async (branchId: string, now: Date) => {
  const branch = await findTenantBranchDetail(branchId, now);

  if (!branch) throw new NotFoundError("Branch not found");

  return branch;
};

export const getTenantBranchDetail = async (branchId: string) => {
  const now = new Date();
  const [branch, history] = await Promise.all([
    getBranchDetailOrThrow(branchId, now),
    findBranchSubscriptionHistory(branchId),
  ]);

  const { admin, _count, ...rest } = branch;
  const card = formatBranchCard({ ...rest, _count }, now);

  return {
    ...card,
    counts: _count,
    tenant: {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      status: admin.status,
      businessName: admin.adminProfile?.businessName ?? null,
    },
    subscriptionHistory: history,
  };
};

export const suspendTenantBranch = async (branchId: string) => {
  const branch = await getBranchDetailOrThrow(branchId, new Date());

  if (branch.status === "SUSPENDED") throw new ConflictError("Branch is already suspended");

  return setBranchStatus(branchId, "SUSPENDED");
};

// Back to ACTIVE if the branch has a running plan or trial, else INACTIVE.
export const activateTenantBranch = async (branchId: string) => {
  const now = new Date();
  const branch = await getBranchDetailOrThrow(branchId, now);

  if (branch.status !== "SUSPENDED") throw new ConflictError("Branch is not suspended");

  const live = await countLiveSubscriptions(branchId, now);

  return setBranchStatus(branchId, live > 0 ? "ACTIVE" : "INACTIVE");
};
