import { z } from "zod";

import { MESSAGE_PURPOSE_KEYS } from "../constants/messaging.js";
import {
  emptyToUndefined,
  idParamSchema,
  optionalQueryDate,
  optionalQueryId,
  optionalQueryString,
  paginationQuerySchema,
} from "./common.schema.js";

const upperEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (value) => (typeof value === "string" ? emptyToUndefined(value.trim().toUpperCase()) : value),
    z.enum(values).optional()
  );

export const TEMPLATE_CATEGORIES = ["UTILITY", "MARKETING", "AUTHENTICATION"] as const;
export const TEMPLATE_STATUSES = ["DRAFT", "PENDING", "APPROVED", "REJECTED", "PAUSED", "DISABLED"] as const;
export const MESSAGE_STATUSES = ["QUEUED", "SENT", "DELIVERED", "READ", "FAILED"] as const;

export const templateIdParamSchema = idParamSchema("templateId");

export const updateMessagingSettingsSchema = z
  .object({
    whatsappEnabled: z.boolean().optional(),
    defaultCountryCode: z.string().trim().regex(/^[1-9][0-9]{0,3}$/, "Digits only, e.g. 91").optional(),
    marketingRate: z.number().min(0).max(100).optional(),
    utilityRate: z.number().min(0).max(100).optional(),
    authenticationRate: z.number().min(0).max(100).optional(),
    // Tenant marketing campaigns
    campaignPricePerMessage: z.number().min(0).max(100).optional(), // INR per message, before GST
    defaultDailyLimit: z.number().int().min(0).max(100000).optional(),
    deliveryTarget: z.number().min(0).max(100).optional(), // % target on the health page
  })
  .refine((body) => Object.keys(body).length > 0, "Send at least one field");

const nullableText = (max: number) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? null : value),
    z.string().trim().max(max).nullable().optional()
  );

const purposeField = z.preprocess(
  (value) => (typeof value === "string" ? (value.trim() === "" ? null : value.trim().toUpperCase()) : value),
  z.enum(MESSAGE_PURPOSE_KEYS).nullable().optional()
);

export const createTemplateSchema = z.object({
  name: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{1,512}$/, "Use lowercase letters, digits and underscores"),
  language: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/, "A language code such as en or en_US").default("en"),
  category: z.enum(TEMPLATE_CATEGORIES),
  purpose: purposeField,
  headerText: nullableText(60),
  bodyText: z.string().trim().min(1).max(1024),
  footerText: nullableText(60),
  exampleValues: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
});

export const updateTemplateSchema = z
  .object({
    category: z.enum(TEMPLATE_CATEGORIES).optional(),
    purpose: purposeField,
    headerText: nullableText(60),
    bodyText: z.string().trim().min(1).max(1024).optional(),
    footerText: nullableText(60),
    exampleValues: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Send at least one field");

export const templateListQuerySchema = z.object({
  status: upperEnum(TEMPLATE_STATUSES),
  category: upperEnum(TEMPLATE_CATEGORIES),
  search: optionalQueryString(100),
});

export const testMessageSchema = z.object({
  templateId: z.string().trim().min(1).max(50),
  to: z.string().trim().min(8).max(20),
  variables: z.array(z.string().trim().min(1).max(500)).max(20).default([]),
});

const range = {
  from: optionalQueryDate,
  to: optionalQueryDate,
  adminId: optionalQueryId,
};

export const messagingSummaryQuerySchema = z.object(range);

export const messagingTenantsQuerySchema = paginationQuerySchema.extend(range);

export const messageLogQuerySchema = paginationQuerySchema.extend({
  ...range,
  branchId: optionalQueryId,
  status: upperEnum(MESSAGE_STATUSES),
  purpose: upperEnum(MESSAGE_PURPOSE_KEYS),
  search: optionalQueryString(100),
});

export type UpdateMessagingSettingsBody = z.infer<typeof updateMessagingSettingsSchema>;
export type CreateTemplateBody = z.infer<typeof createTemplateSchema>;
export type UpdateTemplateBody = z.infer<typeof updateTemplateSchema>;
export type TemplateListQuery = z.infer<typeof templateListQuerySchema>;
export type TestMessageBody = z.infer<typeof testMessageSchema>;
export type MessagingSummaryQuery = z.infer<typeof messagingSummaryQuerySchema>;
export type MessagingTenantsQuery = z.infer<typeof messagingTenantsQuerySchema>;
export type MessageLogQuery = z.infer<typeof messageLogQuerySchema>;
