import logger from "../config/logger.js";
import prisma from "../config/db.js";
import type { Prisma, Role, TicketPriority, TicketStatus } from "../../generated/prisma/client.js";
import { PermissionArea, PermissionLevel, hasPermission } from "../constants/permissions.js";
import type {
  StaffCreateTicketBody,
  StaffMessageBody,
  StaffTicketListQuery,
  TenantCreateTicketBody,
  TenantMessageBody,
  TenantTicketListQuery,
  UpdateTicketBody,
} from "../schemas/ticket.schema.js";
import { runInBackground } from "../utils/background-task.js";
import BadRequestError from "../utils/errors/bad-request-error.js";
import ConflictError from "../utils/errors/conflict-error.js";
import ForbiddenError from "../utils/errors/forbidden-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { getPagination, getPaginationMeta } from "../utils/pagination.js";
import { sendNoticeEmail } from "./email.service.js";
import { sendForPurpose } from "./messaging.service.js";

// Support tickets. Tenants' admins, managers and employees raise them from
// the tenant app; Koowner staff assign, reply, solve and close them.
//
// SLA: the first staff reply is due within SLA_HOURS of the priority.
// "Near SLA" = no reply yet and due within NEAR_SLA_HOURS (or overdue).
// A SOLVED ticket closes by itself after AUTO_CLOSE_DAYS unless the tenant
// replies (which reopens it).

const HOUR_MS = 60 * 60 * 1000;
export const SLA_HOURS: Record<TicketPriority, number> = { URGENT: 2, HIGH: 8, NORMAL: 24, LOW: 72 };
const NEAR_SLA_HOURS = 2;
export const AUTO_CLOSE_DAYS = 5;

const OPEN_STATUSES: TicketStatus[] = ["OPEN", "IN_PROGRESS", "WAITING_ON_CUSTOMER"];

const personSelect = { id: true, name: true, email: true, role: true } satisfies Prisma.UserSelect;

const ticketSelect = {
  id: true,
  number: true,
  subject: true,
  category: true,
  priority: true,
  status: true,
  source: true,
  slaDueAt: true,
  firstRespondedAt: true,
  solvedAt: true,
  closedAt: true,
  lastMessageAt: true,
  createdAt: true,
  updatedAt: true,
  admin: { select: { id: true, name: true, email: true, adminProfile: { select: { businessName: true } } } },
  branch: { select: { id: true, name: true, code: true } },
  requester: { select: personSelect },
  assignee: { select: { id: true, name: true, email: true } },
  _count: { select: { messages: true } },
} satisfies Prisma.SupportTicketSelect;

type TicketRow = Prisma.SupportTicketGetPayload<{ select: typeof ticketSelect }>;

const formatTicket = (ticket: TicketRow, now = new Date()) => {
  const open = OPEN_STATUSES.includes(ticket.status);
  const waitingForFirstReply = open && !ticket.firstRespondedAt;

  return {
    ...ticket,
    reference: `#${ticket.number}`,
    sla: {
      firstReplyDueAt: ticket.slaDueAt,
      breached: ticket.firstRespondedAt ? ticket.firstRespondedAt > ticket.slaDueAt : waitingForFirstReply && ticket.slaDueAt <= now,
      nearBreach: waitingForFirstReply && ticket.slaDueAt > now && ticket.slaDueAt.getTime() - now.getTime() <= NEAR_SLA_HOURS * HOUR_MS,
      firstReplyMinutes: ticket.firstRespondedAt
        ? Math.round((ticket.firstRespondedAt.getTime() - ticket.createdAt.getTime()) / 60_000)
        : null,
    },
  };
};

const statusTimestamps = (status: TicketStatus, now: Date) => ({
  solvedAt: status === "SOLVED" ? now : status === "CLOSED" ? undefined : null,
  closedAt: status === "CLOSED" ? now : null,
});

// ---- Staff side ----

export const getTicketSummary = async (staffId: string) => {
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 24 * HOUR_MS);
  const nearLimit = new Date(now.getTime() + NEAR_SLA_HOURS * HOUR_MS);
  const noReply = { status: { in: OPEN_STATUSES }, firstRespondedAt: null };

  const [open, unassigned, mine, nearSla, breached, solvedThisWeek, responded, byPriority] = await Promise.all([
    prisma.supportTicket.count({ where: { status: { in: OPEN_STATUSES } } }),
    prisma.supportTicket.count({ where: { status: { in: OPEN_STATUSES }, assigneeId: null } }),
    prisma.supportTicket.count({ where: { status: { in: OPEN_STATUSES }, assigneeId: staffId } }),
    prisma.supportTicket.count({ where: { ...noReply, slaDueAt: { gt: now, lte: nearLimit } } }),
    prisma.supportTicket.count({ where: { ...noReply, slaDueAt: { lte: now } } }),
    prisma.supportTicket.count({ where: { solvedAt: { gte: weekAgo } } }),
    prisma.supportTicket.findMany({
      where: { firstRespondedAt: { gte: weekAgo } },
      select: { createdAt: true, firstRespondedAt: true, slaDueAt: true },
      take: 5000,
    }),
    prisma.supportTicket.groupBy({ by: ["priority"], where: { status: { in: OPEN_STATUSES } }, _count: { _all: true } }),
  ]);

  const minutes = responded.map((t) => (t.firstRespondedAt!.getTime() - t.createdAt.getTime()) / 60_000);
  const withinSla = responded.filter((t) => t.firstRespondedAt! <= t.slaDueAt).length;

  return {
    open,
    unassigned,
    mine,
    nearSla,
    breached,
    solvedThisWeek,
    firstReply: {
      lastDays: 7,
      averageMinutes: minutes.length ? Math.round(minutes.reduce((a, b) => a + b, 0) / minutes.length) : null,
      withinSlaPercent: responded.length ? Number(((withinSla / responded.length) * 100).toFixed(1)) : null,
    },
    openByPriority: Object.fromEntries(byPriority.map((row) => [row.priority, row._count._all])),
    slaHours: SLA_HOURS,
  };
};

const staffListWhere = (query: StaffTicketListQuery, staffId: string, now: Date): Prisma.SupportTicketWhereInput => {
  const and: Prisma.SupportTicketWhereInput[] = [];

  switch (query.tab) {
    case "mine":
      and.push({ assigneeId: staffId, status: { in: OPEN_STATUSES } });
      break;
    case "unassigned":
      and.push({ assigneeId: null, status: { in: OPEN_STATUSES } });
      break;
    case "near_sla":
      and.push({
        status: { in: OPEN_STATUSES },
        firstRespondedAt: null,
        slaDueAt: { lte: new Date(now.getTime() + NEAR_SLA_HOURS * HOUR_MS) },
      });
      break;
    case "solved":
      and.push({ status: { in: ["SOLVED", "CLOSED"] } });
      break;
  }

  if (query.status) and.push({ status: query.status });
  if (query.priority) and.push({ priority: query.priority });
  if (query.category) and.push({ category: query.category });
  if (query.adminId) and.push({ adminId: query.adminId });
  if (query.branchId) and.push({ branchId: query.branchId });
  if (query.assigneeId) and.push({ assigneeId: query.assigneeId });

  if (query.search) {
    const number = Number(query.search.replace(/^#/, ""));
    const contains = { contains: query.search, mode: "insensitive" as const };
    and.push({
      OR: [
        ...(Number.isInteger(number) && number > 0 ? [{ number }] : []),
        { subject: contains },
        { admin: { adminProfile: { is: { businessName: contains } } } },
        { requester: { name: contains } },
      ],
    });
  }

  return { AND: and };
};

const PRIORITY_ORDER: Record<TicketPriority, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };

export const listTickets = async (query: StaffTicketListQuery, staffId: string) => {
  const now = new Date();
  const where = staffListWhere(query, staffId, now);
  const { page, limit, skip } = getPagination(query);

  // Work queues sort by what is due first; "solved" by most recent.
  const orderBy: Prisma.SupportTicketOrderByWithRelationInput[] =
    query.tab === "solved" ? [{ updatedAt: "desc" }] : query.tab === "all" ? [{ lastMessageAt: "desc" }] : [{ slaDueAt: "asc" }];

  const [rows, total, tabs] = await Promise.all([
    prisma.supportTicket.findMany({ where, select: ticketSelect, orderBy, skip, take: limit }),
    prisma.supportTicket.count({ where }),
    Promise.all(
      (["all", "mine", "unassigned", "near_sla", "solved"] as const).map(async (tab) => [
        tab,
        await prisma.supportTicket.count({ where: staffListWhere({ ...query, tab, page: undefined, limit: undefined }, staffId, now) }),
      ])
    ),
  ]);

  return {
    items: rows.map((row) => formatTicket(row, now)),
    meta: { ...getPaginationMeta(total, page, limit), tabs: Object.fromEntries(tabs) },
  };
};

const assertAssignable = async (assigneeId: string) => {
  const staff = await prisma.user.findFirst({
    where: { id: assigneeId, role: "SUPER_ADMIN", status: "ACTIVE", deletedAt: null },
    select: { id: true, platformRole: true },
  });

  if (!staff || !hasPermission(staff.platformRole, PermissionArea.TICKETS, PermissionLevel.EDIT)) {
    throw new BadRequestError("The assignee must be an active staff member who can work tickets");
  }
};

export const listAssignees = async () => {
  const staff = await prisma.user.findMany({
    where: { role: "SUPER_ADMIN", status: "ACTIVE", deletedAt: null, platformRole: { not: null } },
    select: {
      id: true,
      name: true,
      email: true,
      platformRole: true,
      _count: { select: { assignedTickets: { where: { status: { in: OPEN_STATUSES } } } } },
    },
    orderBy: { name: "asc" },
  });

  return staff
    .filter((member) => hasPermission(member.platformRole, PermissionArea.TICKETS, PermissionLevel.EDIT))
    .map(({ _count, ...member }) => ({ ...member, openTickets: _count.assignedTickets }));
};

// Who in a tenant may be a requester: the owner, or staff of their branches.
const findTenantMember = (adminId: string, userId: string) =>
  prisma.user.findFirst({
    where: {
      id: userId,
      deletedAt: null,
      OR: [
        { id: adminId, role: "ADMIN" },
        { managedBranch: { is: { adminId, deletedAt: null } } },
        { employeeProfile: { is: { branch: { adminId, deletedAt: null } } } },
      ],
    },
    select: { id: true },
  });

export const createTicketByStaff = async (body: StaffCreateTicketBody, staffId: string) => {
  const tenant = await prisma.user.findFirst({ where: { id: body.adminId, role: "ADMIN", deletedAt: null }, select: { id: true } });
  if (!tenant) throw new NotFoundError("Tenant not found");

  if (body.branchId) {
    const branch = await prisma.branch.findFirst({ where: { id: body.branchId, adminId: tenant.id, deletedAt: null } });
    if (!branch) throw new BadRequestError("The branch does not belong to this tenant");
  }

  const requesterId = body.requesterId ?? tenant.id;
  if (!(await findTenantMember(tenant.id, requesterId))) {
    throw new BadRequestError("The requester must be the tenant's owner or one of its managers or employees");
  }

  if (body.assigneeId) await assertAssignable(body.assigneeId);

  const now = new Date();
  const ticket = await prisma.supportTicket.create({
    data: {
      subject: body.subject,
      category: body.category,
      priority: body.priority,
      source: "STAFF",
      adminId: tenant.id,
      branchId: body.branchId ?? null,
      requesterId,
      assigneeId: body.assigneeId ?? null,
      slaDueAt: new Date(now.getTime() + SLA_HOURS[body.priority] * HOUR_MS),
      // Logged by staff from a call or chat: the first message counts as handled.
      firstRespondedAt: now,
      messages: { create: { authorId: staffId, body: body.body } },
    },
    select: ticketSelect,
  });

  return formatTicket(ticket);
};

const getTicketRowOrThrow = async (ticketId: string) => {
  const ticket = await prisma.supportTicket.findUnique({ where: { id: ticketId }, select: ticketSelect });
  if (!ticket) throw new NotFoundError("Ticket not found");
  return ticket;
};

const messagesFor = (ticketId: string, includeInternal: boolean) =>
  prisma.ticketMessage.findMany({
    where: { ticketId, ...(!includeInternal && { isInternal: false }) },
    select: {
      id: true,
      body: true,
      isInternal: true,
      createdAt: true,
      author: { select: { id: true, name: true, role: true } },
    },
    orderBy: { createdAt: "asc" },
  });

export const getTicketForStaff = async (ticketId: string) => {
  const ticket = await getTicketRowOrThrow(ticketId);
  const messages = await messagesFor(ticket.id, true);

  return {
    ...formatTicket(ticket),
    messages: messages.map((message) => ({ ...message, fromStaff: message.author.role === "SUPER_ADMIN" })),
  };
};

export const updateTicket = async (ticketId: string, body: UpdateTicketBody) => {
  const before = await getTicketRowOrThrow(ticketId);
  if (body.assigneeId) await assertAssignable(body.assigneeId);

  const now = new Date();
  const data: Prisma.SupportTicketUncheckedUpdateInput = {
    ...(body.priority && { priority: body.priority }),
    ...(body.category && { category: body.category }),
    ...(body.assigneeId !== undefined && { assigneeId: body.assigneeId }),
  };

  if (body.status && body.status !== before.status) {
    data.status = body.status;
    Object.assign(data, statusTimestamps(body.status, now));
  }

  // A new priority moves the first-reply deadline, if no one has replied yet.
  if (body.priority && body.priority !== before.priority && !before.firstRespondedAt) {
    data.slaDueAt = new Date(before.createdAt.getTime() + SLA_HOURS[body.priority] * HOUR_MS);
  }

  const ticket = await prisma.supportTicket.update({ where: { id: ticketId }, data, select: ticketSelect });

  const changes: Record<string, { from: unknown; to: unknown }> = {};
  if (before.status !== ticket.status) changes.status = { from: before.status, to: ticket.status };
  if (before.priority !== ticket.priority) changes.priority = { from: before.priority, to: ticket.priority };
  if (before.category !== ticket.category) changes.category = { from: before.category, to: ticket.category };
  if ((before.assignee?.id ?? null) !== (ticket.assignee?.id ?? null)) {
    changes.assignee = { from: before.assignee?.name ?? null, to: ticket.assignee?.name ?? null };
  }

  return { ticket: formatTicket(ticket, now), changes };
};

const notifyRequester = (ticket: TicketRow, reply: string) => {
  runInBackground("ticket.notify", async () => {
    await sendNoticeEmail({
      to: ticket.requester.email,
      subject: `Re: [#${ticket.number}] ${ticket.subject}`,
      greetingName: ticket.requester.name,
      paragraphs: [
        `Koowner support replied to your ticket #${ticket.number} (${ticket.subject}):`,
        reply,
        "Reply from the Help section of the app to continue the conversation.",
      ],
    });
  });

  runInBackground("ticket.whatsapp", async () => {
    const requester = await prisma.user.findUnique({ where: { id: ticket.requester.id }, select: { phone: true } });
    const result = await sendForPurpose("TICKET_REPLY", {
      phone: requester?.phone,
      variables: [ticket.requester.name, `#${ticket.number}`, ticket.subject],
      adminId: ticket.admin.id,
      branchId: ticket.branch?.id ?? null,
    });
    if (result.status === "FAILED") throw new Error(result.error);
  });
};

export const addStaffMessage = async (ticketId: string, body: StaffMessageBody, staffId: string) => {
  const ticket = await getTicketRowOrThrow(ticketId);
  const now = new Date();

  // A public reply waits for the tenant, unless a status was chosen.
  const nextStatus: TicketStatus | undefined =
    body.status ?? (!body.isInternal && OPEN_STATUSES.includes(ticket.status) ? "WAITING_ON_CUSTOMER" : undefined);

  const [message, updated] = await prisma.$transaction([
    prisma.ticketMessage.create({
      data: { ticketId, authorId: staffId, body: body.body, isInternal: body.isInternal },
      select: { id: true, body: true, isInternal: true, createdAt: true, author: { select: { id: true, name: true, role: true } } },
    }),
    prisma.supportTicket.update({
      where: { id: ticketId },
      data: {
        lastMessageAt: now,
        ...(!body.isInternal && !ticket.firstRespondedAt && { firstRespondedAt: now }),
        ...(nextStatus && nextStatus !== ticket.status && { status: nextStatus, ...statusTimestamps(nextStatus, now) }),
        // Replying to an unassigned ticket takes it.
        ...(!ticket.assignee && !body.isInternal && { assigneeId: staffId }),
      },
      select: ticketSelect,
    }),
  ]);

  if (!body.isInternal) notifyRequester(ticket, body.body);

  return { ticket: formatTicket(updated, now), message, statusChanged: updated.status !== ticket.status ? { from: ticket.status, to: updated.status } : null };
};

// ---- Tenant side ----

export interface TenantUser {
  id: string;
  role: Role;
}

interface TenantContext {
  adminId: string;
  branchId: string | null; // the branch a manager or employee works at
  role: Role;
}

const resolveTenantContext = async (user: TenantUser): Promise<TenantContext> => {
  if (user.role === "ADMIN") return { adminId: user.id, branchId: null, role: user.role };

  if (user.role === "MANAGER") {
    const branch = await prisma.branch.findFirst({ where: { managerId: user.id, deletedAt: null }, select: { id: true, adminId: true } });
    if (branch) return { adminId: branch.adminId, branchId: branch.id, role: user.role };
  }

  if (user.role === "EMPLOYEE") {
    const employee = await prisma.employee.findFirst({
      where: { userId: user.id, deletedAt: null },
      select: { branch: { select: { id: true, adminId: true } } },
    });
    if (employee) return { adminId: employee.branch.adminId, branchId: employee.branch.id, role: user.role };
  }

  throw new ForbiddenError("Your account is not linked to a business");
};

// Owners see all their tenant's tickets, managers their branch's, employees their own.
const tenantScope = (context: TenantContext, userId: string): Prisma.SupportTicketWhereInput => {
  if (context.role === "ADMIN") return { adminId: context.adminId };
  if (context.role === "MANAGER") return { adminId: context.adminId, OR: [{ branchId: context.branchId }, { requesterId: userId }] };
  return { requesterId: userId };
};

// What the tenant sees of a ticket: no internal notes, no assignee details.
const formatForTenant = (ticket: TicketRow) => ({
  id: ticket.id,
  reference: `#${ticket.number}`,
  number: ticket.number,
  subject: ticket.subject,
  category: ticket.category,
  priority: ticket.priority,
  status: ticket.status,
  branch: ticket.branch,
  requester: { id: ticket.requester.id, name: ticket.requester.name, role: ticket.requester.role },
  assigned: ticket.assignee !== null,
  firstRespondedAt: ticket.firstRespondedAt,
  solvedAt: ticket.solvedAt,
  closedAt: ticket.closedAt,
  lastMessageAt: ticket.lastMessageAt,
  createdAt: ticket.createdAt,
});

export const createTicketByTenant = async (user: TenantUser, body: TenantCreateTicketBody) => {
  const context = await resolveTenantContext(user);
  let branchId = context.branchId;

  if (body.branchId) {
    if (context.role !== "ADMIN" && body.branchId !== context.branchId) {
      throw new ForbiddenError("You can only raise tickets for your own branch");
    }
    const branch = await prisma.branch.findFirst({ where: { id: body.branchId, adminId: context.adminId, deletedAt: null } });
    if (!branch) throw new BadRequestError("Branch not found");
    branchId = branch.id;
  }

  const now = new Date();
  const ticket = await prisma.supportTicket.create({
    data: {
      subject: body.subject,
      category: body.category,
      priority: body.priority,
      source: "TENANT_APP",
      adminId: context.adminId,
      branchId,
      requesterId: user.id,
      slaDueAt: new Date(now.getTime() + SLA_HOURS[body.priority] * HOUR_MS),
      messages: { create: { authorId: user.id, body: body.body } },
    },
    select: ticketSelect,
  });

  logger.info({ ticketId: ticket.id, number: ticket.number }, "Support ticket raised");
  return formatForTenant(ticket);
};

export const listMyTickets = async (user: TenantUser, query: TenantTicketListQuery) => {
  const context = await resolveTenantContext(user);
  const where: Prisma.SupportTicketWhereInput = {
    AND: [
      tenantScope(context, user.id),
      ...(query.status ? [{ status: query.status }] : []),
      ...(query.search ? [{ subject: { contains: query.search, mode: "insensitive" as const } }] : []),
    ],
  };
  const { page, limit, skip } = getPagination(query);

  const [rows, total] = await Promise.all([
    prisma.supportTicket.findMany({ where, select: ticketSelect, orderBy: { lastMessageAt: "desc" }, skip, take: limit }),
    prisma.supportTicket.count({ where }),
  ]);

  return { items: rows.map(formatForTenant), meta: getPaginationMeta(total, page, limit) };
};

const getTenantTicketOrThrow = async (user: TenantUser, ticketId: string) => {
  const context = await resolveTenantContext(user);
  const ticket = await prisma.supportTicket.findFirst({
    where: { AND: [{ id: ticketId }, tenantScope(context, user.id)] },
    select: ticketSelect,
  });
  if (!ticket) throw new NotFoundError("Ticket not found");
  return ticket;
};

export const getMyTicket = async (user: TenantUser, ticketId: string) => {
  const ticket = await getTenantTicketOrThrow(user, ticketId);
  const messages = await messagesFor(ticket.id, false);

  return {
    ...formatForTenant(ticket),
    messages: messages.map(({ isInternal: _internal, author, ...message }) => ({
      ...message,
      fromSupport: author.role === "SUPER_ADMIN",
      // Staff names stay private: the tenant sees "Koowner Support".
      author: author.role === "SUPER_ADMIN" ? { id: null, name: "Koowner Support" } : { id: author.id, name: author.name },
    })),
  };
};

export const replyAsTenant = async (user: TenantUser, ticketId: string, body: TenantMessageBody) => {
  const ticket = await getTenantTicketOrThrow(user, ticketId);
  if (ticket.status === "CLOSED") throw new ConflictError("This ticket is closed. Raise a new ticket");

  const now = new Date();
  // A reply on a waiting or solved ticket sends it back to support.
  const reopen = ticket.status === "WAITING_ON_CUSTOMER" || ticket.status === "SOLVED";

  const [, updated] = await prisma.$transaction([
    prisma.ticketMessage.create({ data: { ticketId, authorId: user.id, body: body.body } }),
    prisma.supportTicket.update({
      where: { id: ticketId },
      data: { lastMessageAt: now, ...(reopen && { status: "OPEN", solvedAt: null }) },
      select: ticketSelect,
    }),
  ]);

  return formatForTenant(updated);
};

export const closeAsTenant = async (user: TenantUser, ticketId: string) => {
  const ticket = await getTenantTicketOrThrow(user, ticketId);
  if (ticket.status === "CLOSED") throw new ConflictError("This ticket is already closed");

  const now = new Date();
  const updated = await prisma.supportTicket.update({
    where: { id: ticketId },
    data: { status: "CLOSED", closedAt: now, solvedAt: ticket.solvedAt ?? now },
    select: ticketSelect,
  });

  return formatForTenant(updated);
};

// ---- Job ----

export const closeSolvedTickets = async (now: Date) => {
  const { count } = await prisma.supportTicket.updateMany({
    where: { status: "SOLVED", solvedAt: { lte: new Date(now.getTime() - AUTO_CLOSE_DAYS * 24 * HOUR_MS) } },
    data: { status: "CLOSED", closedAt: now },
  });
  return count;
};
