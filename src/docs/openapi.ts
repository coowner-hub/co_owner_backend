import { z } from "zod";

import {
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  sessionRemoveSchema,
  superAdminLoginSchema,
} from "../schemas/auth.schema.js";
import {
  adminIdParamSchema,
  branchIdParamSchema,
  createBranchSchema,
  updateBranchSchema,
} from "../schemas/super-admin.branch.schema.js";
import {
  createAdminSchema,
  getTenantsQuerySchema,
} from "../schemas/super-admin.admin.schema.js";
import {
  paymentIdParamSchema,
  rejectPaymentSchema,
  verifyPaymentSchema,
} from "../schemas/payment.schema.js";
import {
  createStaffSchema,
  staffIdParamSchema,
  staffListQuerySchema,
  staffStatusReasonSchema,
  updateStaffSchema,
} from "../schemas/super-admin.staff.schema.js";
import {
  auditLogExportQuerySchema,
  auditLogListQuerySchema,
} from "../schemas/audit-log.schema.js";
import {
  createPlanSchema,
  planHistoryQuerySchema,
  planIdParamSchema,
  planListQuerySchema,
  trialSettingsSchema,
  updatePlanSchema,
} from "../schemas/plan.schema.js";
import {
  createIndustrySchema,
  industryIdParamSchema,
  industryListQuerySchema,
  updateIndustrySchema,
} from "../schemas/industry.schema.js";
import {
  createFlagSchema,
  evaluateFlagsQuerySchema,
  flagHistoryQuerySchema,
  flagIdParamSchema,
  flagListQuerySchema,
  flagOverrideParamSchema,
  flagOverrideSchema,
  flagRolloutSchema,
  flagRuleSchema,
  updateFlagSchema,
} from "../schemas/feature-flag.schema.js";
import { PermissionArea, PermissionLevel } from "../constants/permissions.js";
import { AuditAction } from "../constants/audit-actions.js";
import { PlatformRole, Role, UserStatus } from "../../generated/prisma/enums.js";

// OpenAPI 3.1 document for the API, served by Swagger UI at /api/docs.
// Request schemas are generated from the same Zod schemas the routes validate
// with, so they stay in sync. When you add a route, add it to `operations` below.

type JsonSchema = Record<string, unknown>;
type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

// ---------------------------------------------------------------------------
// Zod -> JSON Schema
// ---------------------------------------------------------------------------

// Bodies are documented as the client sends them (before transforms);
// params and queries as they are after preprocessing (so "" -> undefined
// helpers show their real type).
const toJsonSchema = (schema: z.ZodType, io: "input" | "output"): JsonSchema => {
  const json = z.toJSONSchema(schema, {
    io,
    unrepresentable: "any",
    override: (ctx) => {
      const def = (ctx.zodSchema as { _zod: { def: { type: string } } })._zod.def;
      if (def.type === "date") {
        ctx.jsonSchema.type = "string";
        ctx.jsonSchema.format = "date-time";
      }
    },
  }) as JsonSchema;

  delete json.$schema;
  return json;
};

// Collect object properties, following allOf (used by z.intersection).
const collectProperties = (
  schema: JsonSchema
): { properties: Record<string, JsonSchema>; required: Set<string> } => {
  const properties: Record<string, JsonSchema> = {};
  const required = new Set<string>();

  const visit = (node: JsonSchema) => {
    Object.assign(properties, (node.properties as Record<string, JsonSchema>) ?? {});
    for (const key of (node.required as string[]) ?? []) required.add(key);
    for (const part of (node.allOf as JsonSchema[]) ?? []) visit(part);
  };

  visit(schema);
  return { properties, required };
};

const toParameters = (schema: z.ZodType, location: "path" | "query") => {
  const { properties, required } = collectProperties(toJsonSchema(schema, "output"));

  return Object.entries(properties).map(([name, propertySchema]) => ({
    name,
    in: location,
    required: location === "path" || required.has(name),
    schema: propertySchema,
  }));
};

// ---------------------------------------------------------------------------
// Shared response schemas
// ---------------------------------------------------------------------------

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const nullable = (schema: JsonSchema): JsonSchema => ({ anyOf: [schema, { type: "null" }] });
const enumOf = (values: Record<string, string>) => ({ type: "string", enum: Object.values(values) });
const dateTime = { type: "string", format: "date-time" };
const anyObject = { type: "object", additionalProperties: true };

const componentSchemas: Record<string, JsonSchema> = {
  ErrorResponse: {
    type: "object",
    properties: {
      success: { type: "boolean", const: false },
      message: { type: "string" },
      errors: nullable({
        type: "array",
        items: {
          type: "object",
          properties: { field: { type: "string" }, message: { type: "string" } },
        },
      }),
      stack: { type: "string", description: "Only when NODE_ENV=development" },
    },
    required: ["success", "message"],
  },
  PaginationMeta: {
    type: "object",
    properties: {
      page: { type: "integer" },
      limit: { type: "integer" },
      totalRecords: { type: "integer" },
      totalPages: { type: "integer" },
      hasNextPage: { type: "boolean" },
      hasPreviousPage: { type: "boolean" },
    },
  },
  PermissionMap: {
    type: "object",
    description: "Permission level for each area of the platform admin.",
    properties: Object.fromEntries(
      Object.values(PermissionArea).map((area) => [area, enumOf(PermissionLevel)])
    ),
  },
  AuthUser: {
    type: "object",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      email: { type: "string", format: "email" },
      role: enumOf(Role),
      platformRole: nullable(enumOf(PlatformRole)),
      permissions: ref("PermissionMap"),
      status: enumOf(UserStatus),
      mustChangePassword: { type: "boolean" },
    },
  },
  TokenResponse: {
    type: "object",
    properties: {
      accessToken: { type: "string" },
      tokenType: { type: "string", const: "Bearer" },
      expiresIn: { type: "integer", description: "Seconds", example: 900 },
      user: ref("AuthUser"),
    },
  },
  Session: {
    type: "object",
    properties: {
      sessionId: { type: "string" },
      userAgent: nullable({ type: "string" }),
      ipAddress: nullable({ type: "string" }),
      createdAt: dateTime,
      expiresAt: dateTime,
      isCurrentSession: { type: "boolean" },
    },
  },
  Staff: {
    type: "object",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      email: { type: "string", format: "email" },
      phone: nullable({ type: "string" }),
      platformRole: enumOf(PlatformRole),
      status: enumOf(UserStatus),
      statusReason: nullable({ type: "string" }),
      mustChangePassword: { type: "boolean" },
      lastLoginAt: nullable(dateTime),
      lastActiveAt: nullable(dateTime),
      createdAt: dateTime,
      updatedAt: dateTime,
      createdBy: nullable({
        type: "object",
        properties: { id: { type: "string" }, name: { type: "string" } },
      }),
    },
  },
  RolePermissions: {
    type: "object",
    properties: {
      roles: {
        type: "array",
        items: {
          type: "object",
          properties: { value: enumOf(PlatformRole), label: { type: "string" } },
        },
      },
      levels: { type: "array", items: enumOf(PermissionLevel) },
      areas: {
        type: "array",
        items: {
          type: "object",
          properties: {
            value: enumOf(PermissionArea),
            label: { type: "string" },
            permissions: {
              type: "object",
              description: "Level for each platform role",
              properties: Object.fromEntries(
                Object.values(PlatformRole).map((role) => [role, enumOf(PermissionLevel)])
              ),
            },
          },
        },
      },
    },
  },
  AuditLogEntry: {
    type: "object",
    properties: {
      id: { type: "string" },
      createdAt: dateTime,
      actor: nullable({
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          email: { type: "string" },
          platformRole: nullable(enumOf(PlatformRole)),
        },
      }),
      action: enumOf(AuditAction),
      actionLabel: { type: "string", example: "Role change" },
      entity: { type: "string", example: "User" },
      entityId: nullable({ type: "string" }),
      targetLabel: nullable({ type: "string", example: "Glow Salon" }),
      summary: nullable({ type: "string", example: "FINANCE to READ_ONLY" }),
      changes: nullable({
        type: "object",
        description: "{ field: { from, to } }",
        additionalProperties: true,
      }),
      metadata: nullable(anyObject),
      adminId: nullable({ type: "string", description: "Tenant (admin user) ID" }),
      branchId: nullable({ type: "string" }),
      ipAddress: nullable({ type: "string" }),
      userAgent: nullable({ type: "string" }),
    },
  },
  Plan: {
    type: "object",
    description: "Money fields are decimal strings. Limits: null = unlimited.",
    properties: {
      id: { type: "string" },
      name: { type: "string", example: "Starter" },
      code: { type: "string", example: "STARTER" },
      description: nullable({ type: "string" }),
      monthlyPrice: { type: "string", example: "499" },
      yearlyPrice: nullable({ type: "string", example: "4990", description: "null = yearly billing not offered" }),
      currency: { type: "string", example: "INR" },
      maxStaffSeats: nullable({ type: "integer" }),
      maxBillsPerMonth: nullable({ type: "integer" }),
      maxMessagesPerMonth: nullable({ type: "integer" }),
      storageLimitMb: nullable({ type: "integer" }),
      highlights: { type: "array", items: { type: "string" } },
      features: nullable({ type: "object", additionalProperties: { type: "boolean" } }),
      isPopular: { type: "boolean" },
      sortOrder: { type: "integer" },
      isActive: { type: "boolean", description: "false = archived" },
      createdAt: dateTime,
      updatedAt: dateTime,
      usage: {
        type: "object",
        description: "Branches and tenants currently on this plan (ACTIVE or TRIAL)",
        properties: { branches: { type: "integer" }, tenants: { type: "integer" } },
      },
      isTrialPlan: { type: "boolean", description: "The free trial currently runs on this plan" },
    },
  },
  TrialSettings: {
    type: "object",
    properties: {
      isEnabled: { type: "boolean" },
      trialDays: { type: "integer", example: 15 },
      planId: nullable({ type: "string" }),
      plan: nullable({
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          code: { type: "string" },
          isActive: { type: "boolean" },
        },
      }),
      updatedAt: dateTime,
    },
  },
  Industry: {
    type: "object",
    description: "An industry pack. `code` is what tenant requests send as `businessType`.",
    properties: {
      id: { type: "string" },
      code: { type: "string", example: "SALON" },
      name: { type: "string", example: "Salon" },
      description: nullable({ type: "string" }),
      terminology: {
        type: "object",
        additionalProperties: { type: "string" },
        example: { customer: "Client", appointment: "Appointment", staff: "Stylist" },
      },
      sortOrder: { type: "integer" },
      isActive: { type: "boolean", description: "false = archived (not offered to new tenants)" },
      createdAt: dateTime,
      updatedAt: dateTime,
      tenantCount: { type: "integer" },
      modules: {
        type: "array",
        description: "Active feature flags switched on for this industry",
        items: {
          type: "object",
          properties: { id: { type: "string" }, key: { type: "string" }, name: { type: "string" } },
        },
      },
    },
  },
  FlagCell: {
    type: "object",
    properties: {
      enabled: { type: "boolean" },
      source: { type: "string", enum: ["RULE", "DEFAULT"], description: "DEFAULT = no rule, uses defaultEnabled" },
    },
  },
  FeatureFlag: {
    type: "object",
    properties: {
      id: { type: "string" },
      key: { type: "string", example: "APPOINTMENTS" },
      name: { type: "string" },
      description: nullable({ type: "string" }),
      defaultEnabled: { type: "boolean" },
      rolloutPercent: { type: "integer", minimum: 0, maximum: 100 },
      isActive: { type: "boolean", description: "false = archived (off everywhere)" },
      createdAt: dateTime,
      updatedAt: dateTime,
      overrideCount: { type: "integer" },
      plans: { type: "object", description: "Cell per plan id", additionalProperties: { $ref: "#/components/schemas/FlagCell" } },
      industries: { type: "object", description: "Cell per industry id", additionalProperties: { $ref: "#/components/schemas/FlagCell" } },
    },
  },
  FlagMatrixColumn: {
    type: "object",
    properties: { id: { type: "string" }, code: { type: "string" }, name: { type: "string" }, isActive: { type: "boolean" } },
  },
  FlagMatrix: {
    type: "object",
    properties: {
      plans: { type: "array", items: { $ref: "#/components/schemas/FlagMatrixColumn" } },
      industries: { type: "array", items: { $ref: "#/components/schemas/FlagMatrixColumn" } },
      flags: { type: "array", items: { $ref: "#/components/schemas/FeatureFlag" } },
    },
  },
  FlagOverride: {
    type: "object",
    properties: {
      id: { type: "string" },
      enabled: { type: "boolean" },
      reason: nullable({ type: "string" }),
      createdAt: dateTime,
      updatedAt: dateTime,
      tenant: {
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          email: { type: "string" },
          status: enumOf(UserStatus),
          businessName: nullable({ type: "string" }),
        },
      },
    },
  },
  FlagEvaluation: {
    type: "object",
    properties: {
      branch: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } } },
      tenant: { type: "object", properties: { id: { type: "string" }, businessName: nullable({ type: "string" }) } },
      industry: nullable({ type: "object", properties: { id: { type: "string" }, code: { type: "string" }, name: { type: "string" } } }),
      subscription: nullable(anyObject),
      flags: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            key: { type: "string" },
            name: { type: "string" },
            enabled: { type: "boolean" },
            reason: {
              type: "string",
              enum: ["ARCHIVED", "TENANT_OVERRIDE", "NO_ACTIVE_SUBSCRIPTION", "PLAN_DISABLED", "INDUSTRY_DISABLED", "OUTSIDE_ROLLOUT", "ENABLED"],
            },
            overrideReason: nullable({ type: "string" }),
          },
        },
      },
    },
  },
  AuditLogFilters: {
    type: "object",
    properties: {
      actions: {
        type: "array",
        items: {
          type: "object",
          properties: { value: enumOf(AuditAction), label: { type: "string" } },
        },
      },
      staff: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            platformRole: nullable(enumOf(PlatformRole)),
          },
        },
      },
    },
  },
};

// ---------------------------------------------------------------------------
// Operation builder
// ---------------------------------------------------------------------------

type Auth =
  | "none"
  | "user" // any signed-in user
  | "refresh-cookie"
  | { area: PermissionArea; level: PermissionLevel }; // platform staff permission

interface Operation {
  method: HttpMethod;
  path: string; // Express style, e.g. /api/v1/super-admin/staff/:staffId
  tag: string;
  summary: string;
  description?: string;
  auth: Auth;
  params?: z.ZodType;
  query?: z.ZodType;
  body?: z.ZodType;
  status?: number; // success status, default 200
  data?: JsonSchema; // schema of `data` in the success envelope
  paginated?: boolean;
  csv?: boolean; // responds with a CSV file instead of JSON
  setsCookie?: boolean;
  deprecated?: boolean;
}

const successEnvelope = (data: JsonSchema | undefined, paginated: boolean): JsonSchema => ({
  type: "object",
  properties: {
    success: { type: "boolean", const: true },
    message: { type: "string" },
    data: data ?? { type: "null" },
    ...(paginated && { meta: ref("PaginationMeta") }),
  },
  required: ["success", "message", "data"],
});

const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: ref("ErrorResponse") } },
});

const buildOperation = (op: Operation) => {
  const parameters = [
    ...(op.params ? toParameters(op.params, "path") : []),
    ...(op.query ? toParameters(op.query, "query") : []),
  ];

  const permission = typeof op.auth === "object" ? op.auth : null;
  const needsBearer = op.auth === "user" || permission !== null;

  const permissionNote = permission
    ? `**Permission:** \`${permission.area}\` ≥ \`${permission.level}\` (platform staff, password already changed).`
    : op.auth === "refresh-cookie"
      ? "**Auth:** refresh-token cookie (`co_owner_refresh_token`), set by login."
      : op.auth === "user"
        ? "**Auth:** any signed-in user."
        : "**Auth:** public.";

  const successStatus = String(op.status ?? 200);

  const responses: Record<string, unknown> = {
    [successStatus]: op.csv
      ? {
          description: "CSV file download",
          content: { "text/csv": { schema: { type: "string" } } },
        }
      : {
          description: "Success",
          ...(op.setsCookie && {
            headers: {
              "Set-Cookie": {
                description: "HttpOnly refresh-token cookie (`co_owner_refresh_token`, path /api/v1/auth)",
                schema: { type: "string" },
              },
            },
          }),
          content: {
            "application/json": { schema: successEnvelope(op.data, op.paginated ?? false) },
          },
        },
  };

  if (op.body || op.query || op.params) responses["400"] = errorResponse("Validation failed");
  if (op.auth !== "none") responses["401"] = errorResponse("Missing, invalid or expired token");
  if (needsBearer) responses["403"] = errorResponse("Not allowed (permission, inactive account, or password change required)");
  if (op.params) responses["404"] = errorResponse("Not found");

  return {
    tags: [op.tag],
    summary: op.summary,
    description: [permissionNote, op.description].filter(Boolean).join("\n\n"),
    ...(op.deprecated && { deprecated: true }),
    ...(needsBearer && { security: [{ bearerAuth: [] }] }),
    ...(op.auth === "refresh-cookie" && { security: [{ refreshCookie: [] }] }),
    ...(parameters.length > 0 && { parameters }),
    ...(op.body && {
      requestBody: {
        required: true,
        content: { "application/json": { schema: toJsonSchema(op.body, "input") } },
      },
    }),
    responses,
  };
};

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

const P = (area: PermissionArea, level: PermissionLevel) => ({ area, level });
const { TENANTS, BILLING, STAFF, AUDIT_LOG, FEATURE_FLAGS } = PermissionArea;
const { VIEW, EDIT, FULL } = PermissionLevel;

const AUTH = "/api/v1/auth";
const ADMINS = "/api/v1/super-admin/admins";
const PAYMENTS = "/api/v1/super-admin/payments";
const STAFF_PATH = "/api/v1/super-admin/staff";
const AUDIT = "/api/v1/super-admin/audit-logs";
const PLANS = "/api/v1/super-admin/plans";
const INDUSTRIES = "/api/v1/super-admin/industries";
const FLAGS = "/api/v1/super-admin/feature-flags";
const IND_TAG = "Industries and feature flags";

const SUBSCRIPTION_CHOICE_NOTE = [
  "**Subscription for the branch** (subscriptions are per branch):",
  "- `startTrial: true`: free trial. Plan and length come from trial settings; send no `planCode` or payment fields. Each tenant gets one trial. The branch is ACTIVE straight away.",
  "- `startTrial: false` (default): `planCode` + `billingCycle` (MONTHLY or YEARLY, default MONTHLY). For a paid plan also send `paymentStatus` and `paymentMethod`. SUCCESS activates the branch; PENDING leaves it INACTIVE until the payment is verified. A free plan (price 0) needs no payment.",
].join("\n");

const LEGACY_ADMINS_NOTE =
  "Legacy route used by the current frontend. Under `/admins/{id}`, the branch routes are registered before the admin update/suspend/activate routes, so `PATCH /admins/{id}`, `/suspend` and `/activate` always run the **branch** handlers.";

const operations: Operation[] = [
  // ---- Health ----
  {
    method: "get", path: "/api/v1/health", tag: "Health", auth: "none",
    summary: "Health check", data: anyObject,
  },

  // ---- Auth ----
  {
    method: "post", path: `${AUTH}/super-admin/login`, tag: "Auth", auth: "none",
    summary: "Platform staff login",
    description: "Returns an access token (15 min) and sets the refresh-token cookie (7 days). The user includes `platformRole` and `permissions`.",
    body: superAdminLoginSchema, data: ref("TokenResponse"), setsCookie: true,
  },
  {
    method: "post", path: `${AUTH}/refresh`, tag: "Auth", auth: "refresh-cookie",
    summary: "Refresh the access token",
    description: "Rotates the refresh-token cookie.",
    data: ref("TokenResponse"), setsCookie: true,
  },
  {
    method: "get", path: `${AUTH}/me`, tag: "Auth", auth: "user",
    summary: "Current user",
    data: {
      type: "object",
      properties: {
        user: {
          type: "object",
          properties: {
            id: { type: "string" },
            email: { type: "string" },
            role: enumOf(Role),
            platformRole: nullable(enumOf(PlatformRole)),
            permissions: ref("PermissionMap"),
            mustChangePassword: { type: "boolean" },
          },
        },
      },
    },
  },
  {
    method: "post", path: `${AUTH}/change-password`, tag: "Auth", auth: "user",
    summary: "Change password",
    description: "Required after first login with a temporary password. Revokes sessions and clears the refresh cookie, so the user must log in again.",
    body: changePasswordSchema,
    data: { type: "object", properties: { user: anyObject, requiresLogin: { type: "boolean" } } },
  },
  {
    method: "post", path: `${AUTH}/forgot-password`, tag: "Auth", auth: "none",
    summary: "Send a password-reset email",
    description: "Always responds with success, whether or not the email is registered.",
    body: forgotPasswordSchema,
  },
  {
    method: "post", path: `${AUTH}/reset-password`, tag: "Auth", auth: "none",
    summary: "Reset password with the emailed token",
    body: resetPasswordSchema,
  },
  {
    method: "post", path: `${AUTH}/logout`, tag: "Auth", auth: "user",
    summary: "Log out this device",
  },
  {
    method: "post", path: `${AUTH}/logout-all`, tag: "Auth", auth: "user",
    summary: "Log out every device",
    data: { type: "object", properties: { sessionsRevoked: { type: "integer" } } },
  },
  {
    method: "get", path: `${AUTH}/sessions`, tag: "Auth", auth: "user",
    summary: "List active sessions (devices)",
    data: {
      type: "object",
      properties: {
        sessions: { type: "array", items: ref("Session") },
        totalSessions: { type: "integer" },
      },
    },
  },
  {
    method: "delete", path: `${AUTH}/sessions/:sessionId`, tag: "Auth", auth: "user",
    summary: "Revoke one session (device)",
    params: sessionRemoveSchema,
    data: { type: "object", properties: { sessionId: { type: "string" } } },
  },

  // ---- Tenants (legacy /admins routes) ----
  {
    method: "post", path: ADMINS, tag: "Tenants (legacy)", auth: P(TENANTS, EDIT),
    summary: "Create a tenant (admin) with first branch, subscription and payment",
    description: `${SUBSCRIPTION_CHOICE_NOTE}\n\nAudited as \`TENANT_CREATED\`.`,
    body: createAdminSchema, status: 201, data: anyObject,
  },
  {
    method: "get", path: ADMINS, tag: "Tenants (legacy)", auth: P(TENANTS, VIEW),
    summary: "List tenants",
    query: getTenantsQuerySchema, data: anyObject,
  },
  {
    method: "post", path: `${ADMINS}/:adminId/branches`, tag: "Tenants (legacy)", auth: P(TENANTS, EDIT),
    summary: "Add a branch to a tenant",
    description: `Creates the branch with its own subscription.\n\n${SUBSCRIPTION_CHOICE_NOTE}\n\nAudited as \`BRANCH_CREATED\`.`,
    params: adminIdParamSchema, body: createBranchSchema, status: 201, data: anyObject,
  },
  {
    method: "get", path: `${ADMINS}/:adminId/branches`, tag: "Tenants (legacy)", auth: P(TENANTS, VIEW),
    summary: "List a tenant's branches",
    params: adminIdParamSchema, data: anyObject,
  },
  {
    method: "get", path: `${ADMINS}/:branchId`, tag: "Tenants (legacy)", auth: P(TENANTS, VIEW),
    summary: "Branch details",
    description: LEGACY_ADMINS_NOTE,
    params: branchIdParamSchema, data: anyObject,
  },
  {
    method: "patch", path: `${ADMINS}/:branchId`, tag: "Tenants (legacy)", auth: P(TENANTS, EDIT),
    summary: "Update a branch",
    description: `Audited as \`BRANCH_UPDATED\`.\n\n${LEGACY_ADMINS_NOTE}`,
    params: branchIdParamSchema, body: updateBranchSchema, data: anyObject,
  },
  {
    method: "patch", path: `${ADMINS}/:branchId/suspend`, tag: "Tenants (legacy)", auth: P(TENANTS, FULL),
    summary: "Suspend a branch",
    description: `Audited as \`BRANCH_SUSPENDED\`.\n\n${LEGACY_ADMINS_NOTE}`,
    params: branchIdParamSchema, data: anyObject,
  },
  {
    method: "patch", path: `${ADMINS}/:branchId/activate`, tag: "Tenants (legacy)", auth: P(TENANTS, FULL),
    summary: "Activate a branch",
    description: `Audited as \`BRANCH_ACTIVATED\`.\n\n${LEGACY_ADMINS_NOTE}`,
    params: branchIdParamSchema, data: anyObject,
  },
  {
    method: "get", path: "/api/v1/super-admin/business-types", tag: "Tenants (legacy)", auth: P(TENANTS, VIEW),
    summary: "List business types",
    description: "Active industries as `{ value: code, label: name, id }`. Manage them under Industries and feature flags.",
    data: anyObject,
  },

  // ---- Payments ----
  {
    method: "get", path: `${PAYMENTS}/pending`, tag: "Payments", auth: P(BILLING, VIEW),
    summary: "Payments waiting for verification",
    data: anyObject,
  },
  {
    method: "patch", path: `${PAYMENTS}/:paymentId/verify`, tag: "Payments", auth: P(BILLING, EDIT),
    summary: "Verify a payment and activate its subscription",
    description: "Audited as `PAYMENT_VERIFIED`.",
    params: paymentIdParamSchema, body: verifyPaymentSchema, data: anyObject,
  },
  {
    method: "patch", path: `${PAYMENTS}/:paymentId/reject`, tag: "Payments", auth: P(BILLING, EDIT),
    summary: "Reject a payment",
    description: "Audited as `PAYMENT_REJECTED`.",
    params: paymentIdParamSchema, body: rejectPaymentSchema, data: anyObject,
  },

  // ---- Plans and free trial ----
  {
    method: "get", path: PLANS, tag: "Plans and free trial", auth: P(BILLING, VIEW),
    summary: "List plans with usage",
    description: "Sorted by `sortOrder`, then price. Archived plans are hidden unless `includeArchived=true`.",
    query: planListQuerySchema, data: { type: "array", items: ref("Plan") },
  },
  {
    method: "get", path: `${PLANS}/history`, tag: "Plans and free trial", auth: P(BILLING, VIEW),
    summary: "Plan and trial-settings change history",
    description: "Audit entries for plans and trial settings, newest first, with before/after values in `changes`.",
    query: planHistoryQuerySchema, data: { type: "array", items: ref("AuditLogEntry") }, paginated: true,
  },
  {
    method: "post", path: PLANS, tag: "Plans and free trial", auth: P(BILLING, EDIT),
    summary: "Create a plan",
    description: "`code` is uppercased and cannot change later. Limits left out or null mean unlimited. Setting `isPopular` removes the badge from every other plan. Audited as `PLAN_CREATED`.",
    body: createPlanSchema, status: 201, data: ref("Plan"),
  },
  {
    method: "get", path: `${PLANS}/:planId`, tag: "Plans and free trial", auth: P(BILLING, VIEW),
    summary: "Plan details",
    params: planIdParamSchema, data: ref("Plan"),
  },
  {
    method: "patch", path: `${PLANS}/:planId`, tag: "Plans and free trial", auth: P(BILLING, EDIT),
    summary: "Edit a plan",
    description: "Price and limit changes apply to **new** subscriptions only; existing ones keep what they bought. Audited as `PLAN_UPDATED` with before/after values.",
    params: planIdParamSchema, body: updatePlanSchema, data: ref("Plan"),
  },
  {
    method: "patch", path: `${PLANS}/:planId/archive`, tag: "Plans and free trial", auth: P(BILLING, FULL),
    summary: "Archive a plan",
    description: "Existing subscriptions continue; the plan cannot be chosen for new ones. The current free-trial plan cannot be archived (409). Audited as `PLAN_ARCHIVED`.",
    params: planIdParamSchema, data: ref("Plan"),
  },
  {
    method: "patch", path: `${PLANS}/:planId/restore`, tag: "Plans and free trial", auth: P(BILLING, FULL),
    summary: "Restore an archived plan",
    description: "Audited as `PLAN_RESTORED`.",
    params: planIdParamSchema, data: ref("Plan"),
  },
  {
    method: "delete", path: `${PLANS}/:planId`, tag: "Plans and free trial", auth: P(BILLING, FULL),
    summary: "Delete a plan that was never used",
    description: "A plan with any subscription cannot be deleted (409); archive it instead. Audited as `PLAN_DELETED`.",
    params: planIdParamSchema, data: { type: "object", properties: { id: { type: "string" } } },
  },
  {
    method: "get", path: "/api/v1/super-admin/trial-settings", tag: "Plans and free trial", auth: P(BILLING, VIEW),
    summary: "Free-trial settings",
    data: ref("TrialSettings"),
  },
  {
    method: "put", path: "/api/v1/super-admin/trial-settings", tag: "Plans and free trial", auth: P(BILLING, FULL),
    summary: "Change free-trial settings",
    description: "Turn the trial on or off, set its length (1-90 days) and choose the plan it runs on (must be active). Applies to trials started from now on. Expired trials are ended automatically every 15 minutes. Audited as `TRIAL_SETTINGS_UPDATED`.",
    body: trialSettingsSchema, data: ref("TrialSettings"),
  },

  // ---- Industries and feature flags ----
  {
    method: "get", path: INDUSTRIES, tag: IND_TAG, auth: P(FEATURE_FLAGS, VIEW),
    summary: "List industries with tenant counts and modules",
    description: "Archived industries are hidden unless `includeArchived=true`.",
    query: industryListQuerySchema, data: { type: "array", items: ref("Industry") },
  },
  {
    method: "post", path: INDUSTRIES, tag: IND_TAG, auth: P(FEATURE_FLAGS, EDIT),
    summary: "Create an industry pack",
    description: "`code` is normalised (\"nail studio\" -> NAIL_STUDIO) and cannot change later. Audited as `INDUSTRY_CREATED`.",
    body: createIndustrySchema, status: 201, data: ref("Industry"),
  },
  {
    method: "get", path: `${INDUSTRIES}/:industryId`, tag: IND_TAG, auth: P(FEATURE_FLAGS, VIEW),
    summary: "Industry details",
    params: industryIdParamSchema, data: ref("Industry"),
  },
  {
    method: "patch", path: `${INDUSTRIES}/:industryId`, tag: IND_TAG, auth: P(FEATURE_FLAGS, EDIT),
    summary: "Edit an industry (name, description, terminology, order)",
    description: "`terminology` replaces the whole object. Audited as `INDUSTRY_UPDATED`.",
    params: industryIdParamSchema, body: updateIndustrySchema, data: ref("Industry"),
  },
  {
    method: "patch", path: `${INDUSTRIES}/:industryId/archive`, tag: IND_TAG, auth: P(FEATURE_FLAGS, FULL),
    summary: "Archive an industry",
    description: "Existing tenants keep it; new tenants cannot choose it. Audited as `INDUSTRY_ARCHIVED`.",
    params: industryIdParamSchema, data: ref("Industry"),
  },
  {
    method: "patch", path: `${INDUSTRIES}/:industryId/restore`, tag: IND_TAG, auth: P(FEATURE_FLAGS, FULL),
    summary: "Restore an archived industry",
    description: "Audited as `INDUSTRY_RESTORED`.",
    params: industryIdParamSchema, data: ref("Industry"),
  },
  {
    method: "get", path: FLAGS, tag: IND_TAG, auth: P(FEATURE_FLAGS, VIEW),
    summary: "Feature-flag matrix (flags x plans x industries)",
    description: "Each flag has one cell per plan and per industry. A cell with `source: DEFAULT` has no rule and uses `defaultEnabled`.",
    query: flagListQuerySchema, data: ref("FlagMatrix"),
  },
  {
    method: "get", path: `${FLAGS}/history`, tag: IND_TAG, auth: P(FEATURE_FLAGS, VIEW),
    summary: "Flag and industry change history",
    query: flagHistoryQuerySchema, data: { type: "array", items: ref("AuditLogEntry") }, paginated: true,
  },
  {
    method: "get", path: `${FLAGS}/evaluate`, tag: IND_TAG, auth: P(FEATURE_FLAGS, VIEW),
    summary: "Which features a branch gets now, and why",
    description: [
      "Order of checks for each flag:",
      "1. Archived flag -> off.",
      "2. Tenant override -> its value.",
      "3. No ACTIVE or TRIAL subscription -> off.",
      "4. The plan cell AND the industry cell must be on.",
      "5. Rollout: a stable bucket per (flag, tenant) must be below `rolloutPercent`.",
    ].join("\n"),
    query: evaluateFlagsQuerySchema, data: ref("FlagEvaluation"),
  },
  {
    method: "post", path: FLAGS, tag: IND_TAG, auth: P(FEATURE_FLAGS, EDIT),
    summary: "Create a feature flag",
    description: "`key` is uppercased and cannot change later; the apps check flags by key. Audited as `FLAG_CREATED`.",
    body: createFlagSchema, status: 201, data: ref("FeatureFlag"),
  },
  {
    method: "get", path: `${FLAGS}/:flagId`, tag: IND_TAG, auth: P(FEATURE_FLAGS, VIEW),
    summary: "Feature flag details",
    params: flagIdParamSchema, data: ref("FeatureFlag"),
  },
  {
    method: "patch", path: `${FLAGS}/:flagId`, tag: IND_TAG, auth: P(FEATURE_FLAGS, EDIT),
    summary: "Edit a feature flag (name, description, default)",
    description: "Audited as `FLAG_UPDATED`.",
    params: flagIdParamSchema, body: updateFlagSchema, data: ref("FeatureFlag"),
  },
  {
    method: "put", path: `${FLAGS}/:flagId/rules`, tag: IND_TAG, auth: P(FEATURE_FLAGS, EDIT),
    summary: "Set one matrix cell (plan or industry)",
    description: "`targetId` is a plan id (scope PLAN) or an industry id (scope INDUSTRY). `enabled: null` clears the cell so it uses `defaultEnabled`. Audited as `FLAG_RULE_CHANGED`.",
    params: flagIdParamSchema, body: flagRuleSchema, data: ref("FeatureFlag"),
  },
  {
    method: "patch", path: `${FLAGS}/:flagId/rollout`, tag: IND_TAG, auth: P(FEATURE_FLAGS, EDIT),
    summary: "Change the rollout percentage",
    description: "Tenants that already have the flag keep it as the percentage grows. Audited as `FLAG_ROLLOUT_CHANGED`.",
    params: flagIdParamSchema, body: flagRolloutSchema, data: ref("FeatureFlag"),
  },
  {
    method: "patch", path: `${FLAGS}/:flagId/archive`, tag: IND_TAG, auth: P(FEATURE_FLAGS, FULL),
    summary: "Archive a feature flag (off everywhere)",
    description: "Rules and overrides are kept for restore. Audited as `FLAG_ARCHIVED`.",
    params: flagIdParamSchema, data: ref("FeatureFlag"),
  },
  {
    method: "patch", path: `${FLAGS}/:flagId/restore`, tag: IND_TAG, auth: P(FEATURE_FLAGS, FULL),
    summary: "Restore an archived feature flag",
    description: "Audited as `FLAG_RESTORED`.",
    params: flagIdParamSchema, data: ref("FeatureFlag"),
  },
  {
    method: "get", path: `${FLAGS}/:flagId/overrides`, tag: IND_TAG, auth: P(FEATURE_FLAGS, VIEW),
    summary: "Tenant overrides for a flag",
    params: flagIdParamSchema, data: { type: "array", items: ref("FlagOverride") },
  },
  {
    method: "put", path: `${FLAGS}/:flagId/overrides/:adminId`, tag: IND_TAG, auth: P(FEATURE_FLAGS, EDIT),
    summary: "Force a flag on or off for one tenant",
    description: "Beats the plan, industry and rollout rules for all the tenant's branches. Audited as `FLAG_OVERRIDE_SET`.",
    params: flagOverrideParamSchema, body: flagOverrideSchema, data: ref("FlagOverride"),
  },
  {
    method: "delete", path: `${FLAGS}/:flagId/overrides/:adminId`, tag: IND_TAG, auth: P(FEATURE_FLAGS, EDIT),
    summary: "Remove a tenant override",
    description: "Audited as `FLAG_OVERRIDE_REMOVED`.",
    params: flagOverrideParamSchema,
    data: { type: "object", properties: { flagId: { type: "string" }, adminId: { type: "string" } } },
  },

  // ---- Staff and roles ----
  {
    method: "get", path: STAFF_PATH, tag: "Staff and roles", auth: P(STAFF, VIEW),
    summary: "List platform staff",
    query: staffListQuerySchema, data: { type: "array", items: ref("Staff") }, paginated: true,
  },
  {
    method: "get", path: `${STAFF_PATH}/roles`, tag: "Staff and roles", auth: P(STAFF, VIEW),
    summary: "Permission matrix by role",
    data: ref("RolePermissions"),
  },
  {
    method: "post", path: STAFF_PATH, tag: "Staff and roles", auth: P(STAFF, FULL),
    summary: "Create a staff member with a temporary password",
    description: "The staff member must change the password on first login. Audited as `STAFF_CREATED`.",
    body: createStaffSchema, status: 201, data: ref("Staff"),
  },
  {
    method: "get", path: `${STAFF_PATH}/:staffId`, tag: "Staff and roles", auth: P(STAFF, VIEW),
    summary: "Staff member details",
    params: staffIdParamSchema, data: ref("Staff"),
  },
  {
    method: "patch", path: `${STAFF_PATH}/:staffId`, tag: "Staff and roles", auth: P(STAFF, FULL),
    summary: "Update a staff member or change their role",
    description: "You cannot change your own role, and the last active `SUPER_ADMIN` cannot be demoted (409). Audited as `STAFF_ROLE_CHANGED` or `STAFF_UPDATED`.",
    params: staffIdParamSchema, body: updateStaffSchema, data: ref("Staff"),
  },
  {
    method: "patch", path: `${STAFF_PATH}/:staffId/suspend`, tag: "Staff and roles", auth: P(STAFF, FULL),
    summary: "Suspend a staff member",
    description: "Signs them out of every device. You cannot suspend yourself or the last active `SUPER_ADMIN`. Audited as `STAFF_SUSPENDED`.",
    params: staffIdParamSchema, body: staffStatusReasonSchema, data: ref("Staff"),
  },
  {
    method: "patch", path: `${STAFF_PATH}/:staffId/activate`, tag: "Staff and roles", auth: P(STAFF, FULL),
    summary: "Re-activate a staff member",
    description: "Audited as `STAFF_ACTIVATED`.",
    params: staffIdParamSchema, body: staffStatusReasonSchema, data: ref("Staff"),
  },

  // ---- Audit log ----
  {
    method: "get", path: AUDIT, tag: "Audit log", auth: P(AUDIT_LOG, VIEW),
    summary: "List audit entries (newest first)",
    description: "`search` matches the target, the change summary, or an exact entity ID. `from` and `to` are ISO date-times.",
    query: auditLogListQuerySchema, data: { type: "array", items: ref("AuditLogEntry") }, paginated: true,
  },
  {
    method: "get", path: `${AUDIT}/filters`, tag: "Audit log", auth: P(AUDIT_LOG, VIEW),
    summary: "Options for the filter dropdowns (actions, staff)",
    data: ref("AuditLogFilters"),
  },
  {
    method: "get", path: `${AUDIT}/export`, tag: "Audit log", auth: P(AUDIT_LOG, VIEW),
    summary: "Export audit entries as CSV (max 10,000 rows)",
    description: "The export itself is audited as `AUDIT_LOG_EXPORTED`.",
    query: auditLogExportQuerySchema, csv: true,
  },
];

// ---------------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------------

const toOpenApiPath = (path: string) => path.replace(/:([A-Za-z0-9_]+)/g, "{$1}");

const buildPaths = () => {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const op of operations) {
    const path = toOpenApiPath(op.path);
    paths[path] ??= {};
    paths[path][op.method] = buildOperation(op);
  }

  return paths;
};

export const buildOpenApiDocument = () => ({
  openapi: "3.1.0",
  info: {
    title: "Koowner API",
    version: "1.0.0",
    description: [
      "Backend API for the Koowner platform.",
      "",
      "Every JSON response uses the envelope `{ success, message, data, meta? }`; errors use `{ success: false, message, errors }`.",
      "",
      "**To try protected routes:** call `POST /api/v1/auth/super-admin/login`, copy `data.accessToken`, click **Authorize** and paste it.",
    ].join("\n"),
  },
  servers: [{ url: "/" }],
  tags: [
    { name: "Health" },
    { name: "Auth" },
    { name: "Tenants (legacy)", description: "`/api/v1/super-admin/admins` routes used by the current frontend." },
    { name: "Payments" },
    { name: "Plans and free trial", description: "Plans are subscribed to per branch, billed monthly or yearly." },
    { name: "Industries and feature flags", description: "Industry packs and the per-plan / per-industry feature matrix." },
    { name: "Staff and roles" },
    { name: "Audit log", description: "Read-only. Audit entries cannot be edited or deleted." },
  ],
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      refreshCookie: { type: "apiKey", in: "cookie", name: "co_owner_refresh_token" },
    },
    schemas: componentSchemas,
  },
  paths: buildPaths(),
});
