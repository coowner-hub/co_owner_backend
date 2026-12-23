import { Router } from "express";

import { authenticate, requirePasswordChangeComplete } from "../middlewares/auth.middleware.js";
import { authorizeRoles } from "../middlewares/authorize-roles.middleware.js";
import { requirePermission } from "../middlewares/require-permission.middleware.js";
import validate from "../middlewares/validate.middleware.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";
import {
  staffCreateTicketSchema,
  staffMessageSchema,
  staffTicketListQuerySchema,
  tenantCreateTicketSchema,
  tenantMessageSchema,
  tenantTicketListQuerySchema,
  ticketIdParamSchema,
  updateTicketSchema,
} from "../schemas/ticket.schema.js";
import {
  addStaffMessageController,
  closeMyTicketController,
  createMyTicketController,
  createStaffTicketController,
  getMyTicketController,
  getStaffTicketController,
  listAssigneesController,
  listMyTicketsController,
  listTicketsController,
  replyMyTicketController,
  ticketSummaryController,
  updateTicketController,
} from "../controllers/ticket.controller.js";

const ticketParams = { params: ticketIdParamSchema };

// ---- /api/v1/super-admin/tickets: Koowner staff ----

export const staffTicketRouter = Router();

staffTicketRouter.use(
  authenticate,
  requirePasswordChangeComplete,
  requirePermission(PermissionArea.TICKETS, PermissionLevel.VIEW)
);

const ticketsEdit = requirePermission(PermissionArea.TICKETS, PermissionLevel.EDIT);

staffTicketRouter.get("/summary", ticketSummaryController);
staffTicketRouter.get("/assignees", listAssigneesController);
staffTicketRouter.get("/", validate({ query: staffTicketListQuerySchema }), listTicketsController);
staffTicketRouter.post("/", ticketsEdit, validate({ body: staffCreateTicketSchema }), createStaffTicketController);
staffTicketRouter.get("/:ticketId", validate(ticketParams), getStaffTicketController);
staffTicketRouter.patch("/:ticketId", ticketsEdit, validate({ ...ticketParams, body: updateTicketSchema }), updateTicketController);
staffTicketRouter.post(
  "/:ticketId/messages",
  ticketsEdit,
  validate({ ...ticketParams, body: staffMessageSchema }),
  addStaffMessageController
);

// ---- /api/v1/support/tickets: the tenant app (owner, manager, employee) ----

export const tenantTicketRouter = Router();

tenantTicketRouter.use(
  authenticate,
  requirePasswordChangeComplete,
  authorizeRoles("ADMIN", "MANAGER", "EMPLOYEE")
);

tenantTicketRouter.get("/", validate({ query: tenantTicketListQuerySchema }), listMyTicketsController);
tenantTicketRouter.post("/", validate({ body: tenantCreateTicketSchema }), createMyTicketController);
tenantTicketRouter.get("/:ticketId", validate(ticketParams), getMyTicketController);
tenantTicketRouter.post("/:ticketId/messages", validate({ ...ticketParams, body: tenantMessageSchema }), replyMyTicketController);
tenantTicketRouter.post("/:ticketId/close", validate(ticketParams), closeMyTicketController);
