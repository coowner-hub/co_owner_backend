import { z } from "zod";

import { emptyToUndefined, idParamSchema, optionalQueryBoolean, optionalQueryString, paginationQuerySchema } from "./common.schema.js";

const upperEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (value) => (typeof value === "string" ? emptyToUndefined(value.trim().toUpperCase()) : value),
    z.enum(values).optional()
  );

export const webhookEventIdParamSchema = idParamSchema("eventId");

export const webhookEventListQuerySchema = paginationQuerySchema.extend({
  source: upperEnum(["RAZORPAY", "WHATSAPP"] as const),
  status: upperEnum(["RECEIVED", "PROCESSED", "IGNORED", "FAILED"] as const),
  eventType: optionalQueryString(100),
  includePayload: optionalQueryBoolean,
});

export type WebhookEventListQuery = z.infer<typeof webhookEventListQuerySchema>;
