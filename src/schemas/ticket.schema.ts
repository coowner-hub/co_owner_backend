import { z } from "zod";

import {
  emptyToUndefined,
  idParamSchema,
  optionalQueryId,
  optionalQueryString,
  paginationQuerySchema,
} from "./common.schema.js";

export const TICKET_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING_ON_CUSTOMER", "SOLVED", "CLOSED"] as const;
export const TICKET_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export const TICKET_CATEGORIES = ["BILLING", "TECHNICAL", "ACCOUNT", "FEATURE_REQUEST", "OTHER"] as const;
export const TICKET_TABS = ["all", "mine", "unassigned", "near_sla", "solved"] as const;

const upperEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (value) => (typeof value === "string" ? emptyToUndefined(value.trim().toUpperCase()) : value),
    z.enum(values).optional()
  );

export const ticketIdParamSchema = idParamSchema("ticketId");

const subject = z.string().trim().min(5).max(200);
const body = z.string().trim().min(2).max(5000);

// ---- Staff (super admin panel) ----

export const staffTicketListQuerySchema = paginationQuerySchema.extend({
  tab: z.preprocess(
    (value) => (typeof value === "string" && value.trim() !== "" ? value.trim().toLowerCase() : "all"),
    z.enum(TICKET_TABS)
  ),
  status: upperEnum(TICKET_STATUSES),
  priority: upperEnum(TICKET_PRIORITIES),
  category: upperEnum(TICKET_CATEGORIES),
  adminId: optionalQueryId,
  branchId: optionalQueryId,
  assigneeId: optionalQueryId,
  search: optionalQueryString(100),
});

export const staffCreateTicketSchema = z.object({
  adminId: z.string().trim().min(1).max(50),
  branchId: z.string().trim().min(1).max(50).nullable().optional(),
  requesterId: z.string().trim().min(1).max(50).optional(), // defaults to the tenant's owner
  subject,
  body,
  category: z.enum(TICKET_CATEGORIES).default("OTHER"),
  priority: z.enum(TICKET_PRIORITIES).default("NORMAL"),
  assigneeId: z.string().trim().min(1).max(50).nullable().optional(),
});

export const updateTicketSchema = z
  .object({
    status: z.enum(TICKET_STATUSES).optional(),
    priority: z.enum(TICKET_PRIORITIES).optional(),
    category: z.enum(TICKET_CATEGORIES).optional(),
    assigneeId: z.string().trim().min(1).max(50).nullable().optional(), // null = unassign
  })
  .refine((value) => Object.keys(value).length > 0, "Send at least one field");

export const staffMessageSchema = z.object({
  body,
  isInternal: z.boolean().default(false), // internal note: never shown to the tenant
  status: z.enum(TICKET_STATUSES).optional(), // e.g. reply and mark SOLVED in one go
});

// ---- Tenant app (admin, manager, employee) ----

export const tenantTicketListQuerySchema = paginationQuerySchema.extend({
  status: upperEnum(TICKET_STATUSES),
  search: optionalQueryString(100),
});

export const tenantCreateTicketSchema = z.object({
  subject,
  body,
  category: z.enum(TICKET_CATEGORIES).default("OTHER"),
  priority: z.enum(TICKET_PRIORITIES).default("NORMAL"),
  branchId: z.string().trim().min(1).max(50).nullable().optional(), // admins only; others use their branch
});

export const tenantMessageSchema = z.object({ body });

export type StaffTicketListQuery = z.infer<typeof staffTicketListQuerySchema>;
export type StaffCreateTicketBody = z.infer<typeof staffCreateTicketSchema>;
export type UpdateTicketBody = z.infer<typeof updateTicketSchema>;
export type StaffMessageBody = z.infer<typeof staffMessageSchema>;
export type TenantTicketListQuery = z.infer<typeof tenantTicketListQuerySchema>;
export type TenantCreateTicketBody = z.infer<typeof tenantCreateTicketSchema>;
export type TenantMessageBody = z.infer<typeof tenantMessageSchema>;
