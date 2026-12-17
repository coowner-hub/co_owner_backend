import { z } from "zod";

// Query strings arrive as strings; treat "" as "not provided".
export const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

export const optionalQueryString = (max = 200) =>
  z.preprocess(emptyToUndefined, z.string().trim().max(max).optional());

export const optionalQueryId = z.preprocess(
  emptyToUndefined,
  z.string().trim().min(1).max(50).optional()
);

export const optionalQueryDate = z.preprocess(
  emptyToUndefined,
  z.coerce.date().optional()
);

// "true" / "false" in a query string.
export const optionalQueryBoolean = z.preprocess(
  (value) => {
    if (typeof value !== "string") return value;
    const normalized = value.trim().toLowerCase();
    if (normalized === "") return undefined;
    if (normalized === "true") return true;
    if (normalized === "false") return false;
    return value;
  },
  z.boolean().optional()
);

export const paginationQuerySchema = z.object({
  page: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).optional()
  ),
  limit: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(100).optional()
  ),
});

export const idParamSchema = (name: string) =>
  z.object({
    [name]: z.string().trim().min(1).max(50),
  });
