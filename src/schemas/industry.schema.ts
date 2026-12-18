import { z } from "zod";

import { idParamSchema, optionalQueryBoolean } from "./common.schema.js";

const industryCode = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[A-Za-z0-9_ -]+$/, "Use letters, numbers, spaces, dashes and underscores only")
  .transform((value) => value.replace(/[\s-]+/g, "_").toUpperCase());

// Words the apps show for this industry, e.g. { "customer": "Client", "staff": "Stylist" }.
const terminology = z
  .record(
    z.string().trim().min(1).max(40).regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, "Keys must be identifiers like customer"),
    z.string().trim().min(1).max(60)
  )
  .refine((value) => Object.keys(value).length <= 30, { message: "At most 30 terms" });

const editableFields = {
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(500).nullable(),
  terminology,
  sortOrder: z.number().int().min(0).max(10_000),
};

export const industryIdParamSchema = idParamSchema("industryId");

export const industryListQuerySchema = z.object({
  includeArchived: optionalQueryBoolean,
});

export const createIndustrySchema = z.object({
  code: industryCode,
  name: editableFields.name,
  description: editableFields.description.optional(),
  terminology: editableFields.terminology.default({}),
  sortOrder: editableFields.sortOrder.default(0),
});

// The code cannot change: tenants and the apps refer to it (it is `businessType`).
export const updateIndustrySchema = z
  .object({
    name: editableFields.name.optional(),
    description: editableFields.description.optional(),
    terminology: editableFields.terminology.optional(),
    sortOrder: editableFields.sortOrder.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "Provide at least one field to update",
  });

export type IndustryListQuery = z.infer<typeof industryListQuerySchema>;
export type CreateIndustryBody = z.infer<typeof createIndustrySchema>;
export type UpdateIndustryBody = z.infer<typeof updateIndustrySchema>;
