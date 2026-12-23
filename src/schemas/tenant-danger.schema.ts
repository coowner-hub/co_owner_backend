import { z } from "zod";

import { idParamSchema } from "./common.schema.js";

export const impersonationIdParamSchema = idParamSchema("impersonationId");

export const impersonateSchema = z.object({
  reason: z.string().trim().min(10, "Say why (at least 10 characters)").max(500),
});

export const deleteTenantSchema = z.object({
  confirmBusinessName: z.string().trim().min(1).max(200), // must match the tenant's business name
  reason: z.string().trim().min(10).max(500),
});

export type ImpersonateBody = z.infer<typeof impersonateSchema>;
export type DeleteTenantBody = z.infer<typeof deleteTenantSchema>;
