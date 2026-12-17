import { z } from "zod";

import { AuditAction } from "../constants/audit-actions.js";
import {
  emptyToUndefined,
  optionalQueryDate,
  optionalQueryId,
  optionalQueryString,
  paginationQuerySchema,
} from "./common.schema.js";

// Filters shared by the list and the CSV export.
// `from` and `to` are ISO date-times (send the end of the day for `to`).
const auditLogFilterSchema = z
  .object({
    search: optionalQueryString(200),
    actorId: optionalQueryId,
    adminId: optionalQueryId,
    action: z.preprocess(emptyToUndefined, z.enum(AuditAction).optional()),
    from: optionalQueryDate,
    to: optionalQueryDate,
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: "`from` must be before `to`",
    path: ["from"],
  });

export const auditLogExportQuerySchema = auditLogFilterSchema;

export const auditLogListQuerySchema = z.intersection(
  auditLogFilterSchema,
  paginationQuerySchema
);

export type AuditLogExportQuery = z.infer<typeof auditLogExportQuerySchema>;
export type AuditLogListQuery = z.infer<typeof auditLogListQuerySchema>;
