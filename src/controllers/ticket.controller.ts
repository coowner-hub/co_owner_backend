import type { Request } from "express";

import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import { getAuditContext, recordAudit } from "../services/audit-log.service.js";
import {
  addStaffMessage,
  closeAsTenant,
  createTicketByStaff,
  createTicketByTenant,
  getMyTicket,
  getTicketForStaff,
  getTicketSummary,
  listAssignees,
  listMyTickets,
  listTickets,
  replyAsTenant,
  updateTicket,
} from "../services/ticket.service.js";
import type {
  StaffCreateTicketBody,
  StaffMessageBody,
  StaffTicketListQuery,
  TenantCreateTicketBody,
  TenantMessageBody,
  TenantTicketListQuery,
  UpdateTicketBody,
} from "../schemas/ticket.schema.js";

const ticketId = (req: Request) => (req.params as { ticketId: string }).ticketId;

const user = (req: Request) => {
  if (!req.user) throw new UnauthorizedError("Authentication required");
  return req.user;
};

const auditTicket = (
  req: Request,
  action: AuditAction,
  ticket: { id: string; number: number; subject: string; admin: { id: string }; branch: { id: string } | null },
  details: { summary?: string; changes?: Record<string, { from: unknown; to: unknown }>; metadata?: Record<string, unknown> } = {}
) =>
  recordAudit(getAuditContext(req), {
    action,
    entity: AuditEntity.SUPPORT_TICKET,
    entityId: ticket.id,
    adminId: ticket.admin.id,
    branchId: ticket.branch?.id ?? null,
    targetLabel: `#${ticket.number} ${ticket.subject}`.slice(0, 200),
    ...details,
  });

// ---- Staff (/super-admin/tickets) ----

export const ticketSummaryController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Ticket summary fetched", data: await getTicketSummary(user(req).id) });
});

export const listTicketsController = asyncHandler(async (req, res) => {
  const { items, meta } = await listTickets(req.query as unknown as StaffTicketListQuery, user(req).id);
  sendResponse(res, HttpStatus.OK, { message: "Tickets fetched", data: items, meta });
});

export const listAssigneesController = asyncHandler(async (_req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Assignees fetched", data: await listAssignees() });
});

export const createStaffTicketController = asyncHandler(async (req, res) => {
  const ticket = await createTicketByStaff(req.body as StaffCreateTicketBody, user(req).id);
  await auditTicket(req, AuditAction.TICKET_CREATED, ticket, { summary: `${ticket.priority} ${ticket.category}` });
  sendResponse(res, HttpStatus.CREATED, { message: `Ticket ${ticket.reference} created`, data: ticket });
});

export const getStaffTicketController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Ticket fetched", data: await getTicketForStaff(ticketId(req)) });
});

export const updateTicketController = asyncHandler(async (req, res) => {
  const { ticket, changes } = await updateTicket(ticketId(req), req.body as UpdateTicketBody);

  if (Object.keys(changes).length > 0) {
    await auditTicket(req, AuditAction.TICKET_UPDATED, ticket, {
      summary: Object.entries(changes)
        .map(([field, change]) => `${field}: ${change.from ?? "none"} to ${change.to ?? "none"}`)
        .join(", "),
      changes,
    });
  }

  sendResponse(res, HttpStatus.OK, { message: "Ticket updated", data: ticket });
});

export const addStaffMessageController = asyncHandler(async (req, res) => {
  const body = req.body as StaffMessageBody;
  const { ticket, message, statusChanged } = await addStaffMessage(ticketId(req), body, user(req).id);

  await auditTicket(req, body.isInternal ? AuditAction.TICKET_NOTE_ADDED : AuditAction.TICKET_REPLIED, ticket, {
    ...(statusChanged && { changes: { status: statusChanged } }),
    metadata: { messageId: message.id },
  });

  sendResponse(res, HttpStatus.CREATED, {
    message: body.isInternal ? "Internal note added" : "Reply sent",
    data: { ticket, message },
  });
});

// ---- Tenant app (/support/tickets) ----

export const createMyTicketController = asyncHandler(async (req, res) => {
  const ticket = await createTicketByTenant(user(req), req.body as TenantCreateTicketBody);
  sendResponse(res, HttpStatus.CREATED, { message: `Ticket ${ticket.reference} raised. Our team will reply soon`, data: ticket });
});

export const listMyTicketsController = asyncHandler(async (req, res) => {
  const { items, meta } = await listMyTickets(user(req), req.query as unknown as TenantTicketListQuery);
  sendResponse(res, HttpStatus.OK, { message: "Tickets fetched", data: items, meta: { ...meta } });
});

export const getMyTicketController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, { message: "Ticket fetched", data: await getMyTicket(user(req), ticketId(req)) });
});

export const replyMyTicketController = asyncHandler(async (req, res) => {
  const ticket = await replyAsTenant(user(req), ticketId(req), req.body as TenantMessageBody);
  sendResponse(res, HttpStatus.CREATED, { message: "Reply added", data: ticket });
});

export const closeMyTicketController = asyncHandler(async (req, res) => {
  const ticket = await closeAsTenant(user(req), ticketId(req));
  sendResponse(res, HttpStatus.OK, { message: "Ticket closed", data: ticket });
});
