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
  updateAdminSchema,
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
import {
  branchStatusSchema,
  cancelSubscriptionSchema,
  changePlanSchema,
  extendTrialSchema,
  planQuoteQuerySchema,
  renewSubscriptionSchema,
  resetTenantPasswordSchema,
  tenantBranchIdParamSchema,
  tenantExportQuerySchema,
  tenantIdParamSchema,
  tenantCitiesQuerySchema,
  tenantListQuerySchema,
  tenantNoteSchema,
  tenantPageQuerySchema,
  tenantPaymentsQuerySchema,
  tenantStatusSchema,
} from "../schemas/super-admin.tenant.schema.js";
import {
  billingBranchIdParamSchema,
  billingPaymentExportQuerySchema,
  billingPaymentIdParamSchema,
  billingPaymentListQuerySchema,
  duesQuerySchema,
  invoiceIdParamSchema,
  invoiceListQuerySchema,
  refundPaymentSchema,
  reminderListQuerySchema,
  sendReminderSchema,
  updateBillingSettingsSchema,
} from "../schemas/billing.schema.js";
import {
  autopayListQuerySchema,
  cancelAutopaySchema,
  paymentLinkSchema,
  setUpAutopaySchema,
} from "../schemas/razorpay.schema.js";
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
  createTemplateSchema,
  messageLogQuerySchema,
  messagingSummaryQuerySchema,
  messagingTenantsQuerySchema,
  templateIdParamSchema,
  templateListQuerySchema,
  testMessageSchema,
  updateMessagingSettingsSchema,
  updateTemplateSchema,
} from "../schemas/messaging.schema.js";
import { webhookEventIdParamSchema, webhookEventListQuerySchema } from "../schemas/system.schema.js";
import {
  atRiskQuerySchema,
  dashboardSummaryQuerySchema,
  mrrMovementQuerySchema,
  nudgeSchema,
  onboardingPipelineQuerySchema,
  onboardingSummaryQuerySchema,
} from "../schemas/dashboard.schema.js";
import { deleteTenantSchema, impersonateSchema, impersonationIdParamSchema } from "../schemas/tenant-danger.schema.js";
import { MESSAGE_PURPOSES } from "../constants/messaging.js";
import {
  approvePassedSchema,
  campaignIdParamSchema,
  campaignReviewQuerySchema,
  cancelCampaignSchema,
  costsQuerySchema,
  createCampaignSchema,
  customerConsentSchema,
  customerIdParamSchema,
  estimateCampaignSchema,
  healthOverviewQuerySchema,
  healthTenantParamSchema,
  markCampaignPaidSchema,
  messageOwnerSchema,
  payCampaignSchema,
  rejectCampaignSchema,
  tenantCampaignListQuerySchema,
  tenantCancelCampaignSchema,
  tenantHealthDetailQuerySchema,
  tenantHealthQuerySchema,
  updateCampaignSchema,
  updateTenantMessagingSchema,
} from "../schemas/campaign.schema.js";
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
  PlanRef: {
    type: "object",
    properties: { id: { type: "string" }, code: { type: "string" }, name: { type: "string" } },
  },
  TenantRow: {
    type: "object",
    properties: {
      id: { type: "string", description: "Tenant (admin user) ID" },
      name: { type: "string" },
      email: { type: "string" },
      phone: nullable({ type: "string" }),
      status: enumOf(UserStatus),
      statusReason: nullable({ type: "string" }),
      mustChangePassword: { type: "boolean" },
      lastLoginAt: nullable(dateTime),
      lastActiveAt: nullable(dateTime),
      createdAt: dateTime,
      businessName: nullable({ type: "string" }),
      businessType: nullable({ type: "string", description: "Industry code" }),
      industry: nullable({ type: "object", properties: { id: { type: "string" }, code: { type: "string" }, name: { type: "string" } } }),
      city: nullable({ type: "string" }),
      state: nullable({ type: "string" }),
      branchCount: { type: "integer" },
      activeBranchCount: { type: "integer" },
      subscriptionState: { type: "string", enum: ["PAID", "TRIAL", "PAST_DUE", "PENDING_PAYMENT", "EXPIRED"] },
      pastDueBranches: { type: "integer", description: "Branches whose paid period ended unpaid (in grace)" },
      plans: { type: "array", items: { type: "object", properties: { code: { type: "string" }, name: { type: "string" } } } },
      mrr: { type: "string", example: "1499.00", description: "Monthly recurring revenue; yearly plans count as price / 12" },
      trialEndsAt: nullable(dateTime),
      pendingPayments: { type: "integer" },
    },
  },
  TenantSummary: {
    type: "object",
    properties: Object.fromEntries(
      ["total", "active", "suspended", "paid", "trial", "pendingPayment", "pastDue", "expired"].map((key) => [key, { type: "integer" }])
    ),
  },
  BranchSubscriptionRow: {
    type: "object",
    properties: {
      id: { type: "string" },
      status: { type: "string", enum: ["PENDING", "TRIAL", "ACTIVE", "PAST_DUE", "EXPIRED", "CANCELLED", "SUSPENDED"] },
      billingCycle: { type: "string", enum: ["MONTHLY", "YEARLY", "TRIAL"] },
      changeType: { type: "string", enum: ["NEW", "TRIAL_CONVERSION", "UPGRADE", "DOWNGRADE", "CYCLE_CHANGE", "RENEWAL"] },
      pricePaid: { type: "string" },
      startsAt: dateTime,
      endsAt: dateTime,
      cancelAtPeriodEnd: { type: "boolean" },
      graceEndsAt: nullable({ ...dateTime, description: "PAST_DUE only: the branch works until this time" }),
      plan: { $ref: "#/components/schemas/PlanRef" },
      scheduledPlan: nullable({ $ref: "#/components/schemas/PlanRef" }),
      scheduledBillingCycle: nullable({ type: "string", enum: ["MONTHLY", "YEARLY"] }),
      payments: { type: "array", items: anyObject },
    },
  },
  BranchCard: {
    type: "object",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      code: { type: "string" },
      city: nullable({ type: "string" }),
      status: { type: "string", enum: ["ACTIVE", "INACTIVE", "SUSPENDED"] },
      manager: nullable(anyObject),
      employeeCount: { type: "integer" },
      subscription: {
        type: "object",
        properties: {
          current: nullable({ $ref: "#/components/schemas/BranchSubscriptionRow" }),
          upcoming: nullable({ $ref: "#/components/schemas/BranchSubscriptionRow" }),
          pending: nullable({ $ref: "#/components/schemas/BranchSubscriptionRow" }),
          pastDue: nullable({ $ref: "#/components/schemas/BranchSubscriptionRow" }),
          mrr: { type: "string" },
        },
      },
    },
  },
  TenantDetail: {
    type: "object",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      email: { type: "string" },
      phone: nullable({ type: "string" }),
      status: enumOf(UserStatus),
      businessName: nullable({ type: "string" }),
      businessType: nullable({ type: "string" }),
      profile: anyObject,
      createdBy: nullable(anyObject),
      featureOverrides: { type: "array", items: anyObject },
      noteCount: { type: "integer" },
      trialUsed: { type: "boolean" },
      totals: {
        type: "object",
        properties: {
          branches: { type: "integer" },
          activeBranches: { type: "integer" },
          mrr: { type: "string" },
          lifetimePaid: { type: "string" },
          pendingPayments: { type: "integer" },
        },
      },
      branches: { type: "array", items: { $ref: "#/components/schemas/BranchCard" } },
    },
  },
  PlanQuote: {
    type: "object",
    properties: {
      changeType: { type: "string", enum: ["NEW", "TRIAL_CONVERSION", "UPGRADE", "DOWNGRADE", "CYCLE_CHANGE", "RENEWAL"] },
      applyAt: { type: "string", enum: ["NOW", "PERIOD_END"] },
      defaultApplyAt: { type: "string", enum: ["NOW", "PERIOD_END"] },
      current: nullable(anyObject),
      newPlan: anyObject,
      billingCycle: { type: "string", enum: ["MONTHLY", "YEARLY"] },
      price: { type: "string", description: "Full price of one new period" },
      prorationCredit: { type: "string", description: "Unused value of the current period, taken off the price" },
      amountDue: { type: "string", description: "Due now before tax (0 when scheduled)" },
      tax: {
        type: "object",
        properties: {
          type: nullable({ type: "string", enum: ["CGST_SGST", "IGST"] }),
          rate: { type: "string" },
          cgst: { type: "string" },
          sgst: { type: "string" },
          igst: { type: "string" },
          amount: { type: "string" },
        },
      },
      totalDue: { type: "string", description: "What the tenant pays: amountDue + tax" },
      pastDue: nullable({ ...anyObject, description: "The lapsed period, when paying during grace" }),
      startsAt: dateTime,
      endsAt: dateTime,
      note: { type: "string" },
    },
  },
  TenantNote: {
    type: "object",
    properties: {
      id: { type: "string" },
      body: { type: "string" },
      createdAt: dateTime,
      author: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, platformRole: nullable(enumOf(PlatformRole)) } },
    },
  },
  BillingSettings: {
    type: "object",
    properties: {
      graceDays: { type: "integer", minimum: 0, maximum: 30 },
      reminderDaysBefore: { type: "array", items: { type: "integer" }, example: [7, 3, 1] },
      remindersEnabled: { type: "boolean" },
      taxEnabled: { type: "boolean" },
      taxRate: { type: "string", example: "18" },
      sacCode: nullable({ type: "string" }),
      legalName: nullable({ type: "string" }),
      gstin: nullable({ type: "string" }),
      pan: nullable({ type: "string" }),
      addressLine: nullable({ type: "string" }),
      city: nullable({ type: "string" }),
      state: nullable({ type: "string" }),
      pincode: nullable({ type: "string" }),
      email: nullable({ type: "string" }),
      phone: nullable({ type: "string" }),
      invoicePrefix: { type: "string", example: "KO" },
      invoiceFooter: nullable({ type: "string" }),
      nextInvoiceSequence: { type: "integer", description: "Number the next invoice gets" },
      updatedAt: dateTime,
    },
  },
  BillingSummary: {
    type: "object",
    properties: {
      currency: { type: "string" },
      month: { type: "object", properties: { from: dateTime, to: dateTime } },
      collected: { type: "object", properties: { count: { type: "integer" }, amount: { type: "string" }, tax: { type: "string" } } },
      refunded: { type: "object", properties: { count: { type: "integer" }, amount: { type: "string" } } },
      net: { type: "string" },
      mrr: { type: "string" },
      arr: { type: "string" },
      payingBranches: { type: "integer" },
      pendingVerification: { type: "object", properties: { count: { type: "integer" }, amount: { type: "string" } } },
      dueIn7Days: { type: "integer" },
      trialsEndingIn7Days: { type: "integer" },
      pastDue: { type: "integer" },
      expiredLast30Days: { type: "integer" },
    },
  },
  DueRow: {
    type: "object",
    properties: {
      state: { type: "string", enum: ["DUE_SOON", "TRIAL_ENDING", "PAST_DUE", "EXPIRED"] },
      subscription: anyObject,
      daysLeft: { type: "integer", description: "Days to endsAt (graceEndsAt for PAST_DUE); negative = days since" },
      renewal: nullable({
        type: "object",
        description: "What renewing costs now (scheduled plan if any). null for trials",
        properties: {
          plan: anyObject,
          billingCycle: { type: "string" },
          currency: { type: "string" },
          price: { type: "string" },
          tax: { type: "string" },
          total: { type: "string" },
        },
      }),
      branch: anyObject,
      tenant: anyObject,
      lastReminder: nullable(anyObject),
    },
  },
  BillingPayment: {
    type: "object",
    properties: {
      id: { type: "string" },
      amount: { type: "string", description: "Total charged, tax included" },
      taxableAmount: nullable({ type: "string" }),
      taxAmount: { type: "string" },
      refundedAmount: { type: "string" },
      netAmount: { type: "string" },
      currency: { type: "string" },
      method: { type: "string" },
      status: { type: "string", enum: ["PENDING", "SUCCESS", "FAILED", "REFUNDED", "PARTIALLY_REFUNDED"] },
      referenceNo: nullable({ type: "string" }),
      invoiceNumber: nullable({ type: "string" }),
      invoiceId: nullable({ type: "string" }),
      paidAt: nullable(dateTime),
      createdAt: dateTime,
      subscription: anyObject,
      branch: anyObject,
      tenant: anyObject,
    },
  },
  Invoice: {
    type: "object",
    properties: {
      id: { type: "string" },
      invoiceNumber: { type: "string", example: "KO/2026-27/00001" },
      issuedAt: dateTime,
      currency: { type: "string" },
      seller: anyObject,
      buyer: anyObject,
      lines: { type: "array", items: anyObject },
      subtotal: { type: "string" },
      credit: { type: "string" },
      taxableAmount: { type: "string" },
      taxType: nullable({ type: "string", enum: ["CGST_SGST", "IGST"] }),
      taxRate: { type: "string" },
      cgst: { type: "string" },
      sgst: { type: "string" },
      igst: { type: "string" },
      total: { type: "string" },
      payment: anyObject,
    },
  },
  BillingReminder: {
    type: "object",
    properties: {
      id: { type: "string" },
      kind: { type: "string", enum: ["DUE_SOON", "TRIAL_ENDING", "PAST_DUE", "EXPIRED"] },
      trigger: { type: "string", enum: ["AUTO", "MANUAL"] },
      channel: { type: "string", enum: ["EMAIL", "WHATSAPP"] },
      daysBefore: nullable({ type: "integer" }),
      recipient: { type: "string" },
      status: { type: "string", enum: ["SENT", "FAILED"] },
      error: nullable({ type: "string" }),
      attempts: { type: "integer" },
      createdAt: dateTime,
      branch: anyObject,
      admin: anyObject,
      sentBy: nullable(anyObject),
    },
  },
  AutopayMandate: {
    type: "object",
    properties: {
      id: { type: "string" },
      branchId: { type: "string" },
      status: { type: "string", enum: ["CREATED", "AUTHENTICATED", "ACTIVE", "PENDING", "HALTED", "CANCELLED", "COMPLETED", "EXPIRED"] },
      plan: { type: "object", properties: { id: { type: "string" }, code: { type: "string" }, name: { type: "string" } } },
      billingCycle: { type: "string", enum: ["MONTHLY", "YEARLY"] },
      baseAmount: { type: "string", description: "Per cycle, before tax" },
      amount: { type: "string", description: "Charged per cycle, tax included" },
      currency: { type: "string" },
      authorizationUrl: nullable({ type: "string", description: "Page where the tenant authorises the mandate" }),
      firstChargeAt: dateTime,
      chargedCount: { type: "integer" },
      lastChargedAt: nullable(dateTime),
      failureReason: nullable({ type: "string" }),
      gatewaySubscriptionId: { type: "string" },
      cancelledAt: nullable(dateTime),
      cancelReason: nullable({ type: "string" }),
      createdAt: dateTime,
    },
  },
  Ticket: {
    type: "object",
    properties: {
      id: { type: "string" },
      number: { type: "integer" },
      reference: { type: "string", example: "#1042" },
      subject: { type: "string" },
      category: { type: "string", enum: ["BILLING", "TECHNICAL", "ACCOUNT", "FEATURE_REQUEST", "OTHER"] },
      priority: { type: "string", enum: ["LOW", "NORMAL", "HIGH", "URGENT"] },
      status: { type: "string", enum: ["OPEN", "IN_PROGRESS", "WAITING_ON_CUSTOMER", "SOLVED", "CLOSED"] },
      source: { type: "string", enum: ["TENANT_APP", "STAFF"] },
      admin: anyObject,
      branch: nullable(anyObject),
      requester: anyObject,
      assignee: nullable(anyObject),
      sla: {
        type: "object",
        properties: {
          firstReplyDueAt: dateTime,
          breached: { type: "boolean" },
          nearBreach: { type: "boolean" },
          firstReplyMinutes: nullable({ type: "integer" }),
        },
      },
      firstRespondedAt: nullable(dateTime),
      solvedAt: nullable(dateTime),
      closedAt: nullable(dateTime),
      lastMessageAt: dateTime,
      createdAt: dateTime,
      messages: { type: "array", items: anyObject, description: "Detail only" },
    },
  },
  MessageTemplate: {
    type: "object",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      language: { type: "string" },
      category: { type: "string", enum: ["UTILITY", "MARKETING", "AUTHENTICATION"] },
      status: { type: "string", enum: ["DRAFT", "PENDING", "APPROVED", "REJECTED", "PAUSED", "DISABLED"] },
      purpose: nullable({ type: "string", enum: Object.keys(MESSAGE_PURPOSES) }),
      headerText: nullable({ type: "string" }),
      bodyText: { type: "string" },
      footerText: nullable({ type: "string" }),
      exampleValues: { type: "array", items: { type: "string" } },
      providerTemplateId: nullable({ type: "string" }),
      rejectionReason: nullable({ type: "string" }),
      submittedAt: nullable(dateTime),
      lastSyncedAt: nullable(dateTime),
    },
  },
  MessageLog: {
    type: "object",
    properties: {
      id: { type: "string" },
      templateName: { type: "string" },
      purpose: nullable({ type: "string" }),
      recipient: { type: "string" },
      status: { type: "string", enum: ["QUEUED", "SENT", "DELIVERED", "READ", "FAILED"] },
      errorCode: nullable({ type: "string" }),
      errorMessage: nullable({ type: "string" }),
      cost: nullable({ type: "string" }),
      sentAt: nullable(dateTime),
      deliveredAt: nullable(dateTime),
      readAt: nullable(dateTime),
      failedAt: nullable(dateTime),
      admin: nullable(anyObject),
      branch: nullable(anyObject),
    },
  },
  DeliveryCounts: {
    type: "object",
    properties: {
      total: { type: "integer" },
      sent: { type: "integer", description: "Accepted by WhatsApp" },
      delivered: { type: "integer" },
      read: { type: "integer" },
      failed: { type: "integer" },
      deliveryRate: nullable({ type: "number" }),
      readRate: nullable({ type: "number" }),
      failureRate: nullable({ type: "number" }),
    },
  },
  WebhookEvent: {
    type: "object",
    properties: {
      id: { type: "string" },
      source: { type: "string", enum: ["RAZORPAY", "WHATSAPP"] },
      eventId: nullable({ type: "string" }),
      eventType: { type: "string" },
      status: { type: "string", enum: ["RECEIVED", "PROCESSED", "IGNORED", "FAILED"] },
      error: nullable({ type: "string" }),
      attempts: { type: "integer" },
      processedAt: nullable(dateTime),
      createdAt: dateTime,
    },
  },
  Campaign: {
    type: "object",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      status: { type: "string", enum: ["DRAFT", "PENDING_REVIEW", "REJECTED", "AWAITING_PAYMENT", "SCHEDULED", "SENDING", "SENT", "CANCELLED", "FAILED"] },
      tenant: anyObject,
      branch: nullable(anyObject),
      audience: { type: "object", properties: { type: { type: "string" }, days: nullable({ type: "integer" }), minVisits: nullable({ type: "integer" }), label: { type: "string", example: "Inactive 30 days" } } },
      messageText: { type: "string" },
      footerText: nullable({ type: "string" }),
      offer: nullable({ type: "string" }),
      preview: { type: "object", properties: { header: { type: "string" }, body: { type: "string" }, footer: nullable({ type: "string" }) } },
      sendAt: dateTime,
      recipientCount: { type: "integer" },
      template: nullable(anyObject),
      price: { type: "object", properties: { pricePerMessage: nullable({ type: "string" }), grossAmount: nullable({ type: "string" }), creditApplied: nullable({ type: "string" }), taxableAmount: nullable({ type: "string" }), taxAmount: nullable({ type: "string" }), totalAmount: nullable({ type: "string" }) } },
      payment: { type: "object", properties: { status: { type: "string", enum: ["NOT_REQUIRED", "PENDING", "PAID"] }, method: nullable({ type: "string" }), linkUrl: nullable({ type: "string" }), paidAt: nullable(dateTime) } },
      review: anyObject,
      delivery: { type: "object", properties: { sentCount: { type: "integer" }, skippedCount: { type: "integer" }, creditIssued: { type: "string" }, holdReason: nullable({ type: "string" }), sentAt: nullable(dateTime) } },
      checks: { type: "array", items: { type: "object", properties: { key: { type: "string" }, label: { type: "string" }, passed: { type: "boolean" }, detail: nullable({ type: "string" }) } } },
    },
  },
  TenantHealthRow: {
    type: "object",
    properties: {
      tenant: anyObject,
      quality: { type: "string", enum: ["GREEN", "MEDIUM", "LOW"] },
      sent: { type: "integer" },
      delivered: { type: "integer" },
      deliveryRate: nullable({ type: "number" }),
      failed: { type: "integer" },
      failureRate: nullable({ type: "number" }),
      optOuts: { type: "integer" },
      optOutRate: nullable({ type: "number" }),
      marketing: { type: "string", enum: ["ACTIVE", "PAUSED"] },
      dailyLimit: { type: "integer" },
      approvalMode: { type: "string", enum: ["EVERY_CAMPAIGN", "AUTO_IF_CHECKS_PASS"] },
    },
  },
  OnboardingRow: {
    type: "object",
    properties: {
      tenant: anyObject,
      stage: { type: "string", enum: ["SIGNED_UP", "LOGGED_IN", "SET_UP", "FIRST_BILL", "ACTIVE"] },
      stuck: { type: "boolean" },
      daysSinceSignup: { type: "integer" },
      nextStep: { type: "string" },
      checklist: {
        type: "object",
        properties: {
          loggedIn: { type: "boolean" },
          servicesAdded: { type: "integer" },
          staffAdded: { type: "integer" },
          branches: { type: "integer" },
          firstBillAt: nullable(dateTime),
          bills: { type: "integer" },
          billsLast7Days: { type: "integer" },
        },
      },
      daysToFirstBill: nullable({ type: "integer" }),
      lastNudge: nullable(anyObject),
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
  | "tenant" // signed-in business owner, manager or employee
  | "signature" // public, checked by the provider's signature header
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
  pdf?: boolean; // responds with a PDF file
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
  const needsBearer = op.auth === "user" || op.auth === "tenant" || permission !== null;

  const permissionNote = permission
    ? `**Permission:** \`${permission.area}\` ≥ \`${permission.level}\` (platform staff, password already changed).`
    : op.auth === "refresh-cookie"
      ? "**Auth:** refresh-token cookie (`co_owner_refresh_token`), set by login."
      : op.auth === "user"
        ? "**Auth:** any signed-in user."
        : op.auth === "tenant"
          ? "**Auth:** tenant-side user (`ADMIN`, `MANAGER` or `EMPLOYEE`) from `POST /api/v1/auth/login`."
          : op.auth === "signature"
            ? "**Auth:** public; the request must carry the provider's signature header."
            : "**Auth:** public.";

  const successStatus = String(op.status ?? 200);

  const responses: Record<string, unknown> = {
    [successStatus]: op.csv
      ? {
          description: "CSV file download",
          content: { "text/csv": { schema: { type: "string" } } },
        }
      : op.pdf
        ? {
            description: "PDF file",
            content: { "application/pdf": { schema: { type: "string", format: "binary" } } },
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
  if (op.auth === "signature") responses["401"] = errorResponse("Bad or missing signature");
  else if (op.auth !== "none") responses["401"] = errorResponse("Missing, invalid or expired token");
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
const { TENANTS, BILLING, STAFF, AUDIT_LOG, FEATURE_FLAGS, DASHBOARD, MESSAGING } = PermissionArea;
const TICKETS_AREA = PermissionArea.TICKETS;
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
const TENANTS_PATH = "/api/v1/super-admin/tenants";
const TEN_TAG = "Tenants";
const SUB_TAG = "Branch subscriptions";
const BILLING_PATH = "/api/v1/super-admin/billing";
const BIL_TAG = "Billing and collections";
const TENANT_BRANCH = `${TENANTS_PATH}/branches/:branchId`;
const RZP_TAG = "Razorpay (payment links and autopay)";
const DASH = "/api/v1/super-admin/dashboard";
const ONB = "/api/v1/super-admin/onboarding";
const TICKETS = "/api/v1/super-admin/tickets";
const SUPPORT = "/api/v1/support/tickets";
const TKT_TAG = "Support tickets (staff)";
const TKT_APP_TAG = "Support tickets (tenant app)";
const MSG = "/api/v1/super-admin/messaging";
const MSG_TAG = "Messaging (WhatsApp)";
const SYSTEM = "/api/v1/super-admin/system";
const CMP_TAG = "Messaging: campaign review";
const HEALTH_TAG = "Messaging: tenant health and costs";
const MKT = "/api/v1/marketing";
const MKT_TAG = "Marketing (tenant app)";
const PAYMENT_CHOICE_NOTE =
  "When money is due, send `paymentStatus` (SUCCESS = already received, PENDING = goes to the pending-payments list for verification) and `paymentMethod`.";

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
    method: "post", path: `${AUTH}/login`, tag: "Auth", auth: "none",
    summary: "Tenant-side login (business owner, manager, employee)",
    description: "Same tokens as the staff login. Staff of a suspended or deleted business get 403; platform staff must use the super-admin login. `user.business` gives the tenant (and the branch, for managers and employees). Rate limited: 10 tries per 15 minutes per e-mail and IP (429).",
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
            impersonatedBy: nullable({ type: "string", description: "Staff id during a view-as-tenant session" }),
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

  // ---- Tenants ----
  {
    method: "get", path: TENANTS_PATH, tag: TEN_TAG, auth: P(TENANTS, VIEW),
    summary: "List tenants (search, filters, sort)",
    description: "`search` matches owner name, business name, email or phone. `subscription`: PAID, TRIAL, PENDING_PAYMENT, PAST_DUE (a branch in its grace days) or EXPIRED (no branch has a running plan, trial or grace).",
    query: tenantListQuerySchema, data: { type: "array", items: ref("TenantRow") }, paginated: true,
  },
  {
    method: "get", path: `${TENANTS_PATH}/cities`, tag: TEN_TAG, auth: P(TENANTS, VIEW),
    summary: "Cities that have tenants (for the city filter dropdown)",
    description: "Distinct cities from tenant profiles and branches, with the state and how many tenants are there; most tenants first. Spellings that differ only in case or spacing are merged. Pass a `city` value to `GET /tenants?city=...` to filter; leave `city` out for all cities. `search` narrows the list (type-ahead).",
    query: tenantCitiesQuerySchema,
    data: { type: "array", items: { type: "object", properties: { city: { type: "string", example: "Hyderabad" }, state: nullable({ type: "string", example: "Telangana" }), tenantCount: { type: "integer", example: 12 } } } },
  },
  {
    method: "get", path: `${TENANTS_PATH}/summary`, tag: TEN_TAG, auth: P(TENANTS, VIEW),
    summary: "Counts for the tenant list tabs",
    data: ref("TenantSummary"),
  },
  {
    method: "get", path: `${TENANTS_PATH}/export`, tag: TEN_TAG, auth: P(TENANTS, VIEW),
    summary: "Export tenants as CSV (same filters as the list, max 10,000)",
    description: "Audited as `TENANTS_EXPORTED`.",
    query: tenantExportQuerySchema, csv: true,
  },
  {
    method: "post", path: TENANTS_PATH, tag: TEN_TAG, auth: P(TENANTS, EDIT),
    summary: "Create a tenant with its first branch",
    description: `Same as the legacy \`POST /admins\`. ${SUBSCRIPTION_CHOICE_NOTE} Audited as \`TENANT_CREATED\`.`,
    body: createAdminSchema, status: 201, data: anyObject,
  },
  {
    method: "get", path: `${TENANTS_PATH}/:adminId`, tag: TEN_TAG, auth: P(TENANTS, VIEW),
    summary: "Tenant detail: profile, branches with subscriptions, totals",
    params: tenantIdParamSchema, data: ref("TenantDetail"),
  },
  {
    method: "patch", path: `${TENANTS_PATH}/:adminId`, tag: TEN_TAG, auth: P(TENANTS, EDIT),
    summary: "Edit a tenant's owner and business profile",
    description: "Audited as `TENANT_UPDATED`.",
    params: tenantIdParamSchema, body: updateAdminSchema, data: anyObject,
  },
  {
    method: "patch", path: `${TENANTS_PATH}/:adminId/suspend`, tag: TEN_TAG, auth: P(TENANTS, FULL),
    summary: "Suspend a tenant",
    description: "Signs out and blocks the owner and every manager and employee of the tenant's branches. Branch statuses are not changed, so activating restores everything. Audited as `TENANT_SUSPENDED`.",
    params: tenantIdParamSchema, body: tenantStatusSchema, data: anyObject,
  },
  {
    method: "patch", path: `${TENANTS_PATH}/:adminId/activate`, tag: TEN_TAG, auth: P(TENANTS, FULL),
    summary: "Re-activate a suspended tenant",
    description: "Audited as `TENANT_ACTIVATED`.",
    params: tenantIdParamSchema, body: tenantStatusSchema, data: anyObject,
  },
  {
    method: "post", path: `${TENANTS_PATH}/:adminId/reset-password`, tag: TEN_TAG, auth: P(TENANTS, FULL),
    summary: "Give the owner a new temporary password",
    description: "Leave `temporaryPassword` out to generate one. It is returned once in `data.temporaryPassword` and never stored or logged in clear. The owner is signed out and must change it at next login. Audited as `TENANT_PASSWORD_RESET`.",
    params: tenantIdParamSchema, body: resetTenantPasswordSchema, data: anyObject,
  },
  {
    method: "get", path: `${TENANTS_PATH}/:adminId/payments`, tag: TEN_TAG, auth: P(TENANTS, VIEW),
    summary: "Payment history across the tenant's branches",
    description: "Each row's `subscription` gives the period the payment covers (`startsAt`, `endsAt`), the subscription's `status`, and `graceEndsAt` while it is past due. A trial row has no payment, so it is not listed.",
    params: tenantIdParamSchema, query: tenantPaymentsQuerySchema, data: { type: "array", items: anyObject }, paginated: true,
  },
  {
    method: "get", path: `${TENANTS_PATH}/:adminId/activity`, tag: TEN_TAG, auth: P(TENANTS, VIEW),
    summary: "Audit-log timeline for the tenant",
    params: tenantIdParamSchema, query: tenantPageQuerySchema, data: { type: "array", items: ref("AuditLogEntry") }, paginated: true,
  },
  {
    method: "get", path: `${TENANTS_PATH}/:adminId/notes`, tag: TEN_TAG, auth: P(TENANTS, VIEW),
    summary: "Internal notes about the tenant (newest first)",
    params: tenantIdParamSchema, query: tenantPageQuerySchema, data: { type: "array", items: ref("TenantNote") }, paginated: true,
  },
  {
    method: "post", path: `${TENANTS_PATH}/:adminId/notes`, tag: TEN_TAG, auth: P(TENANTS, EDIT),
    summary: "Add an internal note",
    description: "Notes are visible to platform staff only. Audited as `TENANT_NOTE_ADDED`.",
    params: tenantIdParamSchema, body: tenantNoteSchema, status: 201, data: ref("TenantNote"),
  },
  {
    method: "get", path: `${TENANTS_PATH}/:adminId/branches`, tag: TEN_TAG, auth: P(TENANTS, VIEW),
    summary: "The tenant's branches with their subscriptions",
    params: tenantIdParamSchema, data: { type: "array", items: ref("BranchCard") },
  },
  {
    method: "post", path: `${TENANTS_PATH}/:adminId/branches`, tag: TEN_TAG, auth: P(TENANTS, EDIT),
    summary: "Add a branch to a tenant",
    description: `${SUBSCRIPTION_CHOICE_NOTE} Audited as \`BRANCH_CREATED\`.`,
    params: tenantIdParamSchema, body: createBranchSchema, status: 201, data: anyObject,
  },
  {
    method: "get", path: TENANT_BRANCH, tag: TEN_TAG, auth: P(TENANTS, VIEW),
    summary: "Branch detail with full subscription history",
    params: tenantBranchIdParamSchema, data: anyObject,
  },
  {
    method: "patch", path: TENANT_BRANCH, tag: TEN_TAG, auth: P(TENANTS, EDIT),
    summary: "Edit a branch",
    description: "Audited as `BRANCH_UPDATED`.",
    params: tenantBranchIdParamSchema, body: updateBranchSchema, data: anyObject,
  },
  {
    method: "patch", path: `${TENANT_BRANCH}/suspend`, tag: TEN_TAG, auth: P(TENANTS, FULL),
    summary: "Suspend one branch",
    description: "Audited as `BRANCH_SUSPENDED`.",
    params: tenantBranchIdParamSchema, body: branchStatusSchema, data: anyObject,
  },
  {
    method: "patch", path: `${TENANT_BRANCH}/activate`, tag: TEN_TAG, auth: P(TENANTS, FULL),
    summary: "Unsuspend a branch",
    description: "Goes back to ACTIVE if it has a running plan or trial, otherwise INACTIVE. Audited as `BRANCH_ACTIVATED`.",
    params: tenantBranchIdParamSchema, body: branchStatusSchema, data: anyObject,
  },

  // ---- Branch subscriptions ----
  {
    method: "get", path: `${TENANT_BRANCH}/subscription/quote`, tag: SUB_TAG, auth: P(BILLING, VIEW),
    summary: "Preview a plan change (price, credit, amount due, dates)",
    description: "Read-only. Shows exactly what `POST .../subscription/change` would do with the same values.",
    params: tenantBranchIdParamSchema, query: planQuoteQuerySchema, data: ref("PlanQuote"),
  },
  {
    method: "post", path: `${TENANT_BRANCH}/subscription/change`, tag: SUB_TAG, auth: P(BILLING, EDIT),
    summary: "Change plan: trial to paid, upgrade, downgrade, monthly/yearly",
    description: [
      "- **Trial to paid** and **upgrade**: start now. The unused part of the current paid period is credited (`prorationCredit`), so `amountDue` = new price - credit. No refunds.",
      "- **Downgrade** and **monthly/yearly switch**: by default scheduled for the end of the period (`applyAt: PERIOD_END`); nothing is charged now and the next renewal uses the new plan. Send `applyAt: NOW` to switch at once.",
      "- Blocked (409) while a payment is pending or the next period is already paid.",
      "",
      PAYMENT_CHOICE_NOTE,
      "",
      "`data.outcome`: ACTIVATED, PAYMENT_PENDING or SCHEDULED. Audited as `SUBSCRIPTION_CHANGED` or `SUBSCRIPTION_CHANGE_SCHEDULED`.",
    ].join("\n"),
    params: tenantBranchIdParamSchema, body: changePlanSchema, data: anyObject,
  },
  {
    method: "delete", path: `${TENANT_BRANCH}/subscription/scheduled-change`, tag: SUB_TAG, auth: P(BILLING, EDIT),
    summary: "Cancel a scheduled plan change",
    description: "Audited as `SUBSCRIPTION_SCHEDULED_CHANGE_CANCELLED`.",
    params: tenantBranchIdParamSchema, data: anyObject,
  },
  {
    method: "post", path: `${TENANT_BRANCH}/subscription/renew`, tag: SUB_TAG, auth: P(BILLING, EDIT),
    summary: "Pay for the next period",
    description: `Uses the scheduled plan if there is one, otherwise the current plan at today's price. Starts when the current period ends; during grace (PAST_DUE) it starts where the lapsed period ended, so the grace days are paid for; after that, now. GST (if enabled) is added to the payment. A trial is not renewed: use change. ${PAYMENT_CHOICE_NOTE} Audited as \`SUBSCRIPTION_RENEWED\`.`,
    params: tenantBranchIdParamSchema, body: renewSubscriptionSchema, data: anyObject,
  },
  {
    method: "post", path: `${TENANT_BRANCH}/subscription/extend-trial`, tag: SUB_TAG, auth: P(BILLING, EDIT),
    summary: "Add days to a trial (or reopen an expired one)",
    description: "A trial can last at most 60 days in total. An expired trial is reopened only if the branch has no other plan. Audited as `TRIAL_EXTENDED`.",
    params: tenantBranchIdParamSchema, body: extendTrialSchema, data: anyObject,
  },
  {
    method: "post", path: `${TENANT_BRANCH}/subscription/cancel`, tag: SUB_TAG, auth: P(BILLING, FULL),
    summary: "Cancel a branch subscription",
    description: "`when: NOW` ends the current period, any prepaid renewal, any grace period and any pending payment at once, and makes the branch inactive (no refund). `when: PERIOD_END` keeps access until the period ends. Audited as `SUBSCRIPTION_CANCELLED` or `SUBSCRIPTION_CANCEL_SCHEDULED`.",
    params: tenantBranchIdParamSchema, body: cancelSubscriptionSchema, data: anyObject,
  },
  {
    method: "post", path: `${TENANT_BRANCH}/subscription/resume`, tag: SUB_TAG, auth: P(BILLING, EDIT),
    summary: "Undo a cancel-at-period-end",
    description: "Audited as `SUBSCRIPTION_RESUMED`.",
    params: tenantBranchIdParamSchema, data: anyObject,
  },

  // ---- Billing and collections ----
  {
    method: "get", path: `${BILLING_PATH}/summary`, tag: BIL_TAG, auth: P(BILLING, VIEW),
    summary: "Collections screen cards",
    description: "Collected, refunded and net for the current month (India time), MRR/ARR before tax, payments waiting for verification, and counts of branches due in 7 days, trials ending in 7 days, past due, and expired in the last 30 days.",
    data: ref("BillingSummary"),
  },
  {
    method: "get", path: `${BILLING_PATH}/dues`, tag: BIL_TAG, auth: P(BILLING, VIEW),
    summary: "Branches to collect from",
    description: [
      "`state` (default DUE_SOON):",
      "- **DUE_SOON**: paid period ends within `days` (default 7) and is not renewed yet.",
      "- **TRIAL_ENDING**: trial ends within `days` (default 7) and is not converted yet.",
      "- **PAST_DUE**: period ended unpaid; the branch works until `subscription.graceEndsAt`.",
      "- **EXPIRED**: grace over, branch inactive. `days` limits to the last N days.",
      "",
      "`renewal` is what renewing costs now, tax included. Renew with `POST /tenants/branches/:branchId/subscription/renew`.",
    ].join("\n"),
    query: duesQuerySchema, data: { type: "array", items: ref("DueRow") }, paginated: true,
  },
  {
    method: "get", path: `${BILLING_PATH}/settings`, tag: BIL_TAG, auth: P(BILLING, VIEW),
    summary: "Billing settings (grace days, reminders, GST, invoice details)",
    data: ref("BillingSettings"),
  },
  {
    method: "put", path: `${BILLING_PATH}/settings`, tag: BIL_TAG, auth: P(BILLING, FULL),
    summary: "Update billing settings",
    description: [
      "Send only the fields to change.",
      "- `graceDays` 0-30: days a branch keeps working after its period ends unpaid. 0 = inactive at once.",
      "- `reminderDaysBefore`: e-mail reminders N days before a period or trial ends (max 5 values).",
      "- `taxEnabled`: adds `taxRate`% GST on top of plan prices. Needs `legalName`, `gstin` and `state`. Same state as the buyer: CGST + SGST; otherwise IGST.",
      "- Changes apply to new payments and invoices only. Audited as `BILLING_SETTINGS_UPDATED`.",
    ].join("\n"),
    body: updateBillingSettingsSchema, data: ref("BillingSettings"),
  },
  {
    method: "get", path: `${BILLING_PATH}/payments`, tag: BIL_TAG, auth: P(BILLING, VIEW),
    summary: "All payments",
    description: "`search` matches reference, invoice number, branch, owner name/e-mail or business name. `from`/`to` filter on the creation date.",
    query: billingPaymentListQuerySchema, data: { type: "array", items: ref("BillingPayment") }, paginated: true,
  },
  {
    method: "get", path: `${BILLING_PATH}/payments/export`, tag: BIL_TAG, auth: P(BILLING, VIEW),
    summary: "Export payments as CSV (max 10,000 rows)",
    description: "Same filters as the list. Audited as `PAYMENTS_EXPORTED`.",
    query: billingPaymentExportQuerySchema, csv: true,
  },
  {
    method: "get", path: `${BILLING_PATH}/payments/:paymentId`, tag: BIL_TAG, auth: P(BILLING, VIEW),
    summary: "Payment detail with its invoice and refunds",
    params: billingPaymentIdParamSchema, data: anyObject,
  },
  {
    method: "post", path: `${BILLING_PATH}/payments/:paymentId/refund`, tag: BIL_TAG, auth: P(BILLING, FULL),
    summary: "Record a refund (full or partial)",
    description: "Records money returned by hand; no money moves here. Leave `amount` out to refund the rest. A **full** refund also cancels the subscription it paid for if that is still running, waiting or in grace, and the branch becomes inactive if nothing else is running. Audited as `PAYMENT_REFUNDED`.",
    params: billingPaymentIdParamSchema, body: refundPaymentSchema, status: 201, data: anyObject,
  },
  {
    method: "post", path: `${BILLING_PATH}/payments/:paymentId/invoice`, tag: BIL_TAG, auth: P(BILLING, EDIT),
    summary: "Issue the invoice of an older paid payment",
    description: "New payments are invoiced automatically when they succeed. Use this for payments made before billing existed. 409 if it already has one. Audited as `INVOICE_ISSUED`.",
    params: billingPaymentIdParamSchema, status: 201, data: ref("Invoice"),
  },
  {
    method: "get", path: `${BILLING_PATH}/invoices`, tag: BIL_TAG, auth: P(BILLING, VIEW),
    summary: "List invoices",
    description: "`search` matches invoice number, branch, owner or business name. `from`/`to` filter on the issue date.",
    query: invoiceListQuerySchema, data: { type: "array", items: anyObject }, paginated: true,
  },
  {
    method: "get", path: `${BILLING_PATH}/invoices/:invoiceId`, tag: BIL_TAG, auth: P(BILLING, VIEW),
    summary: "Invoice detail",
    params: invoiceIdParamSchema, data: ref("Invoice"),
  },
  {
    method: "get", path: `${BILLING_PATH}/invoices/:invoiceId/pdf`, tag: BIL_TAG, auth: P(BILLING, VIEW),
    summary: "Download the invoice as PDF",
    description: "Add `?download=false` to open it in the browser instead of downloading.",
    params: invoiceIdParamSchema, pdf: true,
  },
  {
    method: "get", path: `${BILLING_PATH}/reminders`, tag: BIL_TAG, auth: P(BILLING, VIEW),
    summary: "Reminder history (automatic and manual)",
    query: reminderListQuerySchema, data: { type: "array", items: ref("BillingReminder") }, paginated: true,
  },
  {
    method: "post", path: `${BILLING_PATH}/branches/:branchId/remind`, tag: BIL_TAG, auth: P(BILLING, EDIT),
    summary: "Send a payment reminder now (e-mail and/or WhatsApp)",
    description: "Picks the message from the branch's state: trial ending, renewal due, overdue (in grace) or inactive. `channel`: `EMAIL`, `WHATSAPP` or `BOTH` (default; WhatsApp is skipped, and listed in `skipped`, when it is not set up). 409 if the branch has already renewed, nothing applies, or nothing could be sent on the chosen channel. 502 if every attempt failed (attempts are still logged). Audited as `BILLING_REMINDER_SENT`.",
    params: billingBranchIdParamSchema, body: sendReminderSchema, status: 201,
    data: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["DUE_SOON", "TRIAL_ENDING", "PAST_DUE", "EXPIRED"] },
        reminders: { type: "array", items: ref("BillingReminder") },
        skipped: { type: "array", items: { type: "object", properties: { channel: { type: "string" }, reason: { type: "string" } } } },
      },
    },
  },

  // ---- Razorpay ----
  {
    method: "post", path: `${BILLING_PATH}/payments/:paymentId/payment-link`, tag: RZP_TAG, auth: P(BILLING, EDIT),
    summary: "Create a Razorpay payment link for a pending payment",
    description: "For a PENDING payment of a PENDING subscription. With `notify: true` (default) Razorpay e-mails / texts the link to the tenant. The link is valid 14 days. When it is paid, the Razorpay webhook marks the payment SUCCESS, starts the subscription and issues the invoice. Asking again returns the same link (200). Rejecting the payment cancels the link. Audited as `PAYMENT_LINK_CREATED`.",
    params: billingPaymentIdParamSchema, body: paymentLinkSchema, status: 201,
    data: { type: "object", properties: { paymentId: { type: "string" }, linkId: { type: "string" }, url: { type: "string" }, reused: { type: "boolean" }, notified: { type: "boolean" } } },
  },
  {
    method: "get", path: `${BILLING_PATH}/autopay`, tag: RZP_TAG, auth: P(BILLING, VIEW),
    summary: "List autopay mandates",
    query: autopayListQuerySchema, data: { type: "array", items: ref("AutopayMandate") }, paginated: true,
  },
  {
    method: "get", path: `${BILLING_PATH}/branches/:branchId/autopay`, tag: RZP_TAG, auth: P(BILLING, VIEW),
    summary: "Autopay of one branch (current mandate and history)",
    params: billingBranchIdParamSchema,
    data: { type: "object", properties: { branch: anyObject, razorpayConfigured: { type: "boolean" }, current: nullable(ref("AutopayMandate")), history: { type: "array", items: ref("AutopayMandate") } } },
  },
  {
    method: "post", path: `${BILLING_PATH}/branches/:branchId/autopay`, tag: RZP_TAG, auth: P(BILLING, EDIT),
    summary: "Set up autopay (UPI autopay / card / e-mandate)",
    description: "Creates a Razorpay subscription and returns `authorizationUrl`: share it with the tenant, who authorises the mandate once. The first charge is when the current paid period (or trial) ends; during grace, at once. Each charge becomes a renewal row, payment and invoice through the webhook, and the renewal reminders stop. Renews the current (or scheduled) plan; `planCode` + `billingCycle` are needed only for a branch on a trial or with no paid plan. A plan change or cancellation cancels the mandate. 409 if one is already open or a payment is pending. Audited as `AUTOPAY_SET_UP`.",
    params: billingBranchIdParamSchema, body: setUpAutopaySchema, status: 201, data: ref("AutopayMandate"),
  },
  {
    method: "post", path: `${BILLING_PATH}/branches/:branchId/autopay/cancel`, tag: RZP_TAG, auth: P(BILLING, FULL),
    summary: "Cancel autopay",
    description: "Cancels the Razorpay subscription at once. The branch keeps its paid period and gets renewal reminders again. Audited as `AUTOPAY_CANCELLED`.",
    params: billingBranchIdParamSchema, body: cancelAutopaySchema, data: ref("AutopayMandate"),
  },

  // ---- Webhooks ----
  {
    method: "post", path: "/api/v1/webhooks/razorpay", tag: "Webhooks", auth: "signature",
    summary: "Razorpay webhook",
    description: "Set this URL in the Razorpay dashboard with the secret in RAZORPAY_WEBHOOK_SECRET, and enable `payment_link.paid`, `payment.failed` and the `subscription.*` events. Checked with `X-Razorpay-Signature`; duplicates (same `X-Razorpay-Event-Id`) are dropped. Events are stored, answered with 200 at once and processed in the background (see System > webhook events).",
  },
  {
    method: "get", path: "/api/v1/webhooks/whatsapp", tag: "Webhooks", auth: "none",
    summary: "WhatsApp webhook verification (Meta)",
    description: "Meta calls this once with `hub.mode=subscribe`, `hub.verify_token` (must equal WHATSAPP_VERIFY_TOKEN) and `hub.challenge`, which is echoed back.",
  },
  {
    method: "post", path: "/api/v1/webhooks/whatsapp", tag: "Webhooks", auth: "signature",
    summary: "WhatsApp webhook (delivery status, template review)",
    description: "Subscribe the app to the `messages` and `message_template_status_update` fields. Checked with `X-Hub-Signature-256` (WHATSAPP_APP_SECRET).",
  },

  // ---- Dashboard ----
  {
    method: "get", path: `${DASH}/summary`, tag: "Dashboard", auth: P(DASHBOARD, VIEW),
    summary: "KPI cards",
    description: "MRR (before tax; yearly = price / 12) and active tenants, each against the start of the range; new and churned tenants; trial conversion; overdue branches; revenue collected in the range.",
    query: dashboardSummaryQuerySchema, data: anyObject,
  },
  {
    method: "get", path: `${DASH}/mrr-movement`, tag: "Dashboard", auth: P(DASHBOARD, VIEW),
    summary: "MRR by month: new, expansion, contraction, churn",
    description: "Calendar months in India. The current month is `partial`. Rebuilt from the subscription history.",
    query: mrrMovementQuerySchema, data: anyObject,
  },
  {
    method: "get", path: `${DASH}/revenue-by-industry`, tag: "Dashboard", auth: P(DASHBOARD, VIEW),
    summary: "MRR and active tenants by industry", data: anyObject,
  },
  {
    method: "get", path: `${DASH}/tenants-by-plan`, tag: "Dashboard", auth: P(DASHBOARD, VIEW),
    summary: "Tenants, branches and MRR by plan", data: anyObject,
  },
  {
    method: "get", path: `${DASH}/at-risk`, tag: "Dashboard", auth: P(DASHBOARD, VIEW),
    summary: "Tenants at risk of leaving, with reasons",
    description: "Reasons: PAST_DUE, RECENTLY_EXPIRED, AUTOPAY_FAILING, TRIAL_ENDING (3 days), INACTIVE_OWNER (14 days), SUPPORT_ISSUES (high / urgent or late tickets), MESSAGE_FAILURES (20%+ failed this week). Score 0-100; `meta.byReason` counts each reason.",
    query: atRiskQuerySchema, data: { type: "array", items: anyObject }, paginated: true,
  },

  // ---- Onboarding ----
  {
    method: "get", path: `${ONB}/summary`, tag: "Onboarding", auth: P(TENANTS, VIEW),
    summary: "Onboarding funnel, activation rate, time to first bill, stuck",
    description: "Stages: SIGNED_UP > LOGGED_IN (set own password) > SET_UP (a service and a staff member) > FIRST_BILL > ACTIVE (5 bills, one in the last 7 days). Stuck: not active after 7 days (14 days after the first bill). Covers tenants who signed up in `range`.",
    query: onboardingSummaryQuerySchema, data: anyObject,
  },
  {
    method: "get", path: `${ONB}/pipeline`, tag: "Onboarding", auth: P(TENANTS, VIEW),
    summary: "Pipeline (kanban) rows",
    description: "`meta.columns` counts each stage and STUCK. Stuck tenants come first.",
    query: onboardingPipelineQuerySchema, data: { type: "array", items: ref("OnboardingRow") }, paginated: true,
  },
  {
    method: "post", path: `${ONB}/:adminId/nudge`, tag: "Onboarding", auth: P(TENANTS, EDIT),
    summary: "Nudge a tenant to their next step",
    description: "E-mail and / or WhatsApp (template purpose ONBOARDING_NUDGE). 409 if the tenant is already active or was nudged in the last 24 hours (send `force: true`). 502 if nothing could be sent. Audited as `TENANT_NUDGED`.",
    params: tenantIdParamSchema, body: nudgeSchema, status: 201, data: anyObject,
  },

  // ---- Tickets (staff) ----
  {
    method: "get", path: `${TICKETS}/summary`, tag: TKT_TAG, auth: P(TICKETS_AREA, VIEW),
    summary: "Ticket counters (open, unassigned, mine, near SLA, breached, first reply time)",
    description: "First-reply SLA by priority: URGENT 2 h, HIGH 8 h, NORMAL 24 h, LOW 72 h. Near SLA = due within 2 hours.",
    data: anyObject,
  },
  {
    method: "get", path: `${TICKETS}/assignees`, tag: TKT_TAG, auth: P(TICKETS_AREA, VIEW),
    summary: "Staff who can be assigned tickets, with their open count", data: { type: "array", items: anyObject },
  },
  {
    method: "get", path: TICKETS, tag: TKT_TAG, auth: P(TICKETS_AREA, VIEW),
    summary: "Ticket queue",
    description: "`tab`: all, mine, unassigned, near_sla, solved; `meta.tabs` has the count of each. `search` matches #number, subject, business or requester.",
    query: staffTicketListQuerySchema, data: { type: "array", items: ref("Ticket") }, paginated: true,
  },
  {
    method: "post", path: TICKETS, tag: TKT_TAG, auth: P(TICKETS_AREA, EDIT),
    summary: "Log a ticket for a tenant (from a call or chat)",
    description: "`requesterId` defaults to the tenant's owner and must belong to the tenant. Audited as `TICKET_CREATED`.",
    body: staffCreateTicketSchema, status: 201, data: ref("Ticket"),
  },
  {
    method: "get", path: `${TICKETS}/:ticketId`, tag: TKT_TAG, auth: P(TICKETS_AREA, VIEW),
    summary: "Ticket with all messages (internal notes included)",
    params: ticketIdParamSchema, data: ref("Ticket"),
  },
  {
    method: "patch", path: `${TICKETS}/:ticketId`, tag: TKT_TAG, auth: P(TICKETS_AREA, EDIT),
    summary: "Change status, priority, category or assignee",
    description: "`assigneeId: null` unassigns. A new priority moves the first-reply deadline if nobody has replied. SOLVED tickets close by themselves after 5 days. Audited as `TICKET_UPDATED`.",
    params: ticketIdParamSchema, body: updateTicketSchema, data: ref("Ticket"),
  },
  {
    method: "post", path: `${TICKETS}/:ticketId/messages`, tag: TKT_TAG, auth: P(TICKETS_AREA, EDIT),
    summary: "Reply to the tenant, or add an internal note",
    description: "A public reply counts as the first response, takes an unassigned ticket, sets WAITING_ON_CUSTOMER (unless `status` is given) and e-mails the requester (and WhatsApp, purpose TICKET_REPLY). `isInternal: true` notes are never shown to the tenant. Audited as `TICKET_REPLIED` / `TICKET_NOTE_ADDED`.",
    params: ticketIdParamSchema, body: staffMessageSchema, status: 201, data: anyObject,
  },

  // ---- Tickets (tenant app) ----
  {
    method: "get", path: SUPPORT, tag: TKT_APP_TAG, auth: "tenant",
    summary: "My tickets",
    description: "Owners see all their business's tickets, managers their branch's (and their own), employees their own.",
    query: tenantTicketListQuerySchema, data: { type: "array", items: anyObject }, paginated: true,
  },
  {
    method: "post", path: SUPPORT, tag: TKT_APP_TAG, auth: "tenant",
    summary: "Raise a ticket",
    description: "Managers and employees raise it for their own branch; owners may pick a `branchId`.",
    body: tenantCreateTicketSchema, status: 201, data: anyObject,
  },
  {
    method: "get", path: `${SUPPORT}/:ticketId`, tag: TKT_APP_TAG, auth: "tenant",
    summary: "Ticket with the conversation (no internal notes; staff shown as Koowner Support)",
    params: ticketIdParamSchema, data: anyObject,
  },
  {
    method: "post", path: `${SUPPORT}/:ticketId/messages`, tag: TKT_APP_TAG, auth: "tenant",
    summary: "Reply",
    description: "Reopens a WAITING_ON_CUSTOMER or SOLVED ticket. 409 on a closed ticket.",
    params: ticketIdParamSchema, body: tenantMessageSchema, status: 201, data: anyObject,
  },
  {
    method: "post", path: `${SUPPORT}/:ticketId/close`, tag: TKT_APP_TAG, auth: "tenant",
    summary: "Close my ticket", params: ticketIdParamSchema, data: anyObject,
  },

  // ---- Messaging ----
  {
    method: "get", path: `${MSG}/summary`, tag: MSG_TAG, auth: P(MESSAGING, VIEW),
    summary: "Sent, delivered, read, failed and cost (default: last 30 days)",
    description: "Delivery rate = delivered / sent. Cost uses the rates in messaging settings and Meta's pricing info from the webhooks. `byPurpose` and `byDay` (India dates) are included.",
    query: messagingSummaryQuerySchema, data: { allOf: [ref("DeliveryCounts"), anyObject] },
  },
  {
    method: "get", path: `${MSG}/tenants`, tag: MSG_TAG, auth: P(MESSAGING, VIEW),
    summary: "Delivery per tenant (worst first) with a quality grade",
    description: "`quality`: HIGH (< 5% failed), MEDIUM (5-20%), LOW (20%+).",
    query: messagingTenantsQuerySchema, data: { type: "array", items: anyObject }, paginated: true,
  },
  {
    method: "get", path: `${MSG}/logs`, tag: MSG_TAG, auth: P(MESSAGING, VIEW),
    summary: "Message log",
    query: messageLogQuerySchema, data: { type: "array", items: ref("MessageLog") }, paginated: true,
  },
  {
    method: "get", path: `${MSG}/settings`, tag: MSG_TAG, auth: P(MESSAGING, VIEW),
    summary: "Messaging settings",
    description: "`whatsappConfigured` / `templatesConfigured` say whether the server has the Meta keys.",
    data: anyObject,
  },
  {
    method: "put", path: `${MSG}/settings`, tag: MSG_TAG, auth: P(MESSAGING, FULL),
    summary: "Update messaging settings",
    description: "`whatsappEnabled` is the master switch for every WhatsApp send (400 if the server has no keys). Rates are per conversation in INR, for the cost estimate. Audited as `MESSAGING_SETTINGS_UPDATED`.",
    body: updateMessagingSettingsSchema, data: anyObject,
  },
  {
    method: "get", path: `${MSG}/purposes`, tag: MSG_TAG, auth: P(MESSAGING, VIEW),
    summary: "System message purposes and the variables each template must use",
    data: { type: "array", items: anyObject },
  },
  {
    method: "get", path: `${MSG}/templates`, tag: MSG_TAG, auth: P(MESSAGING, VIEW),
    summary: "List templates", query: templateListQuerySchema, data: { type: "array", items: ref("MessageTemplate") },
  },
  {
    method: "post", path: `${MSG}/templates`, tag: MSG_TAG, auth: P(MESSAGING, EDIT),
    summary: "Create a template (draft)",
    description: "Placeholders are {{1}}, {{2}} ... in order, with one example value each. A `purpose` links it to a system message; its variable count must match (see /purposes). One template per purpose. Submit it to Meta afterwards. Audited as `TEMPLATE_CREATED`.",
    body: createTemplateSchema, status: 201, data: ref("MessageTemplate"),
  },
  {
    method: "post", path: `${MSG}/templates/sync`, tag: MSG_TAG, auth: P(MESSAGING, EDIT),
    summary: "Pull review states from Meta",
    description: "Webhooks also update states as Meta reviews. Audited as `TEMPLATES_SYNCED`.",
    data: anyObject,
  },
  {
    method: "get", path: `${MSG}/templates/:templateId`, tag: MSG_TAG, auth: P(MESSAGING, VIEW),
    summary: "Template detail", params: templateIdParamSchema, data: ref("MessageTemplate"),
  },
  {
    method: "patch", path: `${MSG}/templates/:templateId`, tag: MSG_TAG, auth: P(MESSAGING, EDIT),
    summary: "Edit a template",
    description: "Content can change only while DRAFT or REJECTED (a rejected one goes back to DRAFT). `purpose` can always change. Audited as `TEMPLATE_UPDATED`.",
    params: templateIdParamSchema, body: updateTemplateSchema, data: ref("MessageTemplate"),
  },
  {
    method: "post", path: `${MSG}/templates/:templateId/submit`, tag: MSG_TAG, auth: P(MESSAGING, EDIT),
    summary: "Submit a draft to Meta for review",
    description: "Needs WHATSAPP_BUSINESS_ACCOUNT_ID. 502 with Meta's message if Meta refuses it. Audited as `TEMPLATE_SUBMITTED`.",
    params: templateIdParamSchema, data: ref("MessageTemplate"),
  },
  {
    method: "delete", path: `${MSG}/templates/:templateId`, tag: MSG_TAG, auth: P(MESSAGING, FULL),
    summary: "Delete a template",
    description: "Also deleted on Meta if it was submitted. A template already used for messages is only DISABLED. Audited as `TEMPLATE_DELETED`.",
    params: templateIdParamSchema, data: anyObject,
  },
  {
    method: "post", path: `${MSG}/test`, tag: MSG_TAG, auth: P(MESSAGING, EDIT),
    summary: "Send a test message with an approved template",
    description: "Works even while `whatsappEnabled` is off, so templates can be tried first. 502 if WhatsApp refuses it (logged). Audited as `TEST_MESSAGE_SENT`.",
    body: testMessageSchema, status: 201, data: anyObject,
  },

  // ---- System ----
  {
    method: "get", path: `${SYSTEM}/status`, tag: "System", auth: P(MESSAGING, VIEW),
    summary: "System status",
    description: "OK / DEGRADED / DOWN with a list of `issues`; database latency, integrations, the subscription job's last run, background tasks, webhooks, failed messages and reminders (24 h), and request latency (p50 / p95 / p99, last 15 minutes, this process).",
    data: anyObject,
  },
  {
    method: "get", path: `${SYSTEM}/webhook-events`, tag: "System", auth: P(MESSAGING, VIEW),
    summary: "Webhook events received",
    query: webhookEventListQuerySchema, data: { type: "array", items: ref("WebhookEvent") }, paginated: true,
  },
  {
    method: "post", path: `${SYSTEM}/webhook-events/:eventId/retry`, tag: "System", auth: P(MESSAGING, FULL),
    summary: "Process a failed webhook event again",
    description: "409 if it is already processed. Audited as `WEBHOOK_RETRIED`.",
    params: webhookEventIdParamSchema, data: ref("WebhookEvent"),
  },

  // ---- Danger zone ----
  {
    method: "post", path: `${TENANTS_PATH}/:adminId/impersonate`, tag: "Danger zone", auth: P(TENANTS, FULL),
    summary: "View as tenant (read-only, 15 minutes)",
    description: "Returns an access token for the tenant's owner account. Every request other than GET is refused (403), and the tenant sees the session in their device list. Use it in the tenant app; there is no refresh. Audited as `TENANT_IMPERSONATED`.",
    params: tenantIdParamSchema, body: impersonateSchema, status: 201, data: anyObject,
  },
  {
    method: "get", path: `${TENANTS_PATH}/:adminId/impersonations`, tag: "Danger zone", auth: P(TENANTS, VIEW),
    summary: "View-as-tenant sessions of a tenant (last 50)", params: tenantIdParamSchema, data: { type: "array", items: anyObject },
  },
  {
    method: "post", path: `${TENANTS_PATH}/impersonations/:impersonationId/end`, tag: "Danger zone", auth: P(TENANTS, EDIT),
    summary: "End a view-as-tenant session now",
    description: "Audited as `IMPERSONATION_ENDED`.",
    params: impersonationIdParamSchema, data: anyObject,
  },
  {
    method: "get", path: `${TENANTS_PATH}/:adminId/export-data`, tag: "Danger zone", auth: P(TENANTS, FULL),
    summary: "Export everything stored for the tenant (JSON download)",
    description: "Profile, branches, staff accounts, subscriptions, payments, invoices, customers, employees, catalogue, appointments, sales, expenses, taxes, tickets (no internal notes) and messages. No passwords. Audited as `TENANT_DATA_EXPORTED`.",
    params: tenantIdParamSchema, data: anyObject,
  },
  {
    method: "delete", path: `${TENANTS_PATH}/:adminId`, tag: "Danger zone", auth: P(TENANTS, FULL),
    summary: "Delete a tenant",
    description: "`confirmBusinessName` must match the business name. Cannot be undone from the API: open subscriptions are cancelled, pending payments closed, autopay and payment links cancelled, branches removed, the owner and all staff disabled with their e-mail and phone freed, sessions revoked, open tickets closed. Records (payments, invoices) are kept. Export the data first if needed. Audited as `TENANT_DELETED`.",
    params: tenantIdParamSchema, body: deleteTenantSchema, data: anyObject,
  },

  // ---- Messaging and health (new design) ----
  {
    method: "get", path: `${MSG}/overview`, tag: HEALTH_TAG, auth: P(MESSAGING, VIEW),
    summary: "Header cards: sent, delivered, failed, waiting for approval",
    description: "All WhatsApp messages (system and campaigns) in the window. `range`: today (default), yesterday, 7d, 30d, or `from` / `to` dates (India days). `sent.changePercent` compares with the previous window of the same length. `delivered.target` is the delivery target from messaging settings. `failed.byReason` groups Meta's error codes.",
    query: healthOverviewQuerySchema, data: anyObject,
  },
  {
    method: "get", path: `${MSG}/campaigns`, tag: CMP_TAG, auth: P(MESSAGING, VIEW),
    summary: "Needs review: campaigns waiting for approval",
    description: "Defaults to status PENDING_REVIEW, oldest first. Each row has the tenant's live `quality` (last 30 days) and `checks` (opted-in audience, opt-out line, template approved by WhatsApp, within daily limit, tenant quality not LOW, marketing not paused). `meta.needsReview` and `meta.passedAllChecks` drive the tab badge and the \"Approve N that passed all checks\" button. `status=ALL` (or another status) shows history.",
    query: campaignReviewQuerySchema, data: { type: "array", items: anyObject }, paginated: true,
  },
  {
    method: "get", path: `${MSG}/campaigns/export`, tag: CMP_TAG, auth: P(MESSAGING, VIEW),
    summary: "Export the campaign list (CSV)", query: campaignReviewQuerySchema, csv: true,
  },
  {
    method: "get", path: `${MSG}/campaigns/reject-reasons`, tag: CMP_TAG, auth: P(MESSAGING, VIEW),
    summary: "Reasons for the reject dropdown", data: { type: "array", items: { type: "object", properties: { key: { type: "string" }, label: { type: "string" } } } },
  },
  {
    method: "post", path: `${MSG}/campaigns/approve-passed`, tag: CMP_TAG, auth: P(MESSAGING, EDIT),
    summary: "Approve every waiting campaign that passed all checks",
    description: "Without a body: all PENDING_REVIEW campaigns whose checks all pass. With `campaignIds`: only those. Returns `approved` and `skipped` (with the reason). Each approval is audited as `CAMPAIGN_APPROVED`.",
    body: approvePassedSchema, data: anyObject,
  },
  {
    method: "get", path: `${MSG}/campaigns/:campaignId`, tag: CMP_TAG, auth: P(MESSAGING, VIEW),
    summary: "Review page: campaign, preview, checks, tenant numbers",
    description: "`estimatedCost` = messages x price per message (+ GST, less the tenant's credit). `tenantStats`: delivery and opt-out rates over 30 days and past campaigns approved / rejected. `nextCampaignId`: the next one in the queue.",
    params: campaignIdParamSchema, data: ref("Campaign"),
  },
  {
    method: "post", path: `${MSG}/campaigns/:campaignId/approve`, tag: CMP_TAG, auth: P(MESSAGING, EDIT),
    summary: "Approve a campaign",
    description: "Counts the audience again, fixes the price (MessagingSettings.campaignPricePerMessage x messages), uses the tenant's credit, adds GST, and moves it to AWAITING_PAYMENT (SCHEDULED if credit covered it). With Razorpay configured a payment link is created and e-mailed to the owner. Audited as `CAMPAIGN_APPROVED`.",
    params: campaignIdParamSchema, data: ref("Campaign"),
  },
  {
    method: "post", path: `${MSG}/campaigns/:campaignId/reject`, tag: CMP_TAG, auth: P(MESSAGING, EDIT),
    summary: "Reject a campaign with a reason",
    description: "For PENDING_REVIEW or AWAITING_PAYMENT. The owner gets the reason and note by e-mail and can edit and resubmit. A note is required when the reason is OTHER. Audited as `CAMPAIGN_REJECTED`.",
    params: campaignIdParamSchema, body: rejectCampaignSchema, data: ref("Campaign"),
  },
  {
    method: "post", path: `${MSG}/campaigns/:campaignId/mark-paid`, tag: CMP_TAG, auth: P(BILLING, EDIT),
    summary: "Record a manual payment (cash, UPI, bank transfer)",
    description: "For an AWAITING_PAYMENT campaign: it becomes SCHEDULED and the payment link is cancelled. Audited as `CAMPAIGN_MARKED_PAID`.",
    params: campaignIdParamSchema, body: markCampaignPaidSchema, data: ref("Campaign"),
  },
  {
    method: "post", path: `${MSG}/campaigns/:campaignId/cancel`, tag: CMP_TAG, auth: P(MESSAGING, FULL),
    summary: "Cancel a campaign before it is sent",
    description: "Anything paid comes back as tenant credit (before GST) for the next campaign. Not possible once SENDING. Audited as `CAMPAIGN_CANCELLED`.",
    params: campaignIdParamSchema, body: cancelCampaignSchema, data: anyObject,
  },
  {
    method: "get", path: `${MSG}/tenant-health`, tag: HEALTH_TAG, auth: P(MESSAGING, VIEW),
    summary: "Tenant health: numbers by tenant",
    description: "Tenants with messages in the window, plus any whose marketing is paused. `meta.byQuality` and `meta.paused` give counts for the filter chips.",
    query: tenantHealthQuerySchema, data: { type: "array", items: ref("TenantHealthRow") }, paginated: true,
  },
  {
    method: "get", path: `${MSG}/tenant-health/export`, tag: HEALTH_TAG, auth: P(MESSAGING, VIEW),
    summary: "Export tenant health (CSV)", query: tenantHealthQuerySchema, csv: true,
  },
  {
    method: "get", path: `${MSG}/tenant-health/:adminId`, tag: HEALTH_TAG, auth: P(MESSAGING, VIEW),
    summary: "Side panel: marketing controls, numbers and why messages failed",
    description: "`marketing`: status, pause reason, effective `dailyLimit` (custom or platform default), `approvalMode`, `creditBalance`. `failureReasons`: Number not on WhatsApp, Customer opted out, Template problem, Sending limit reached, Other.",
    params: healthTenantParamSchema, query: tenantHealthDetailQuerySchema, data: anyObject,
  },
  {
    method: "patch", path: `${MSG}/tenant-health/:adminId`, tag: HEALTH_TAG, auth: P(MESSAGING, FULL),
    summary: "Pause / resume marketing, change daily limit or approval mode",
    description: "`{ marketingStatus: \"ACTIVE\" }` = Resume sending. Pausing needs a `reason`; scheduled campaigns wait while paused. `dailyLimit: null` returns to the platform default. `approvalMode: AUTO_IF_CHECKS_PASS` lets campaigns that pass every check skip the queue. Audited as `TENANT_MARKETING_UPDATED`.",
    params: healthTenantParamSchema, body: updateTenantMessagingSchema, data: anyObject,
  },
  {
    method: "post", path: `${MSG}/tenant-health/:adminId/message-owner`, tag: HEALTH_TAG, auth: P(MESSAGING, EDIT),
    summary: "Message the owner (e-mail)",
    description: "Sends an e-mail to the tenant owner. 502 if it could not be sent. Audited as `TENANT_OWNER_MESSAGED`.",
    params: healthTenantParamSchema, body: messageOwnerSchema, status: 201, data: anyObject,
  },
  {
    method: "get", path: `${MSG}/costs`, tag: HEALTH_TAG, auth: P(MESSAGING, VIEW),
    summary: "Costs: WhatsApp cost by tenant",
    description: "Cost comes from Meta's pricing in the delivery webhooks x the rates in messaging settings. `share` is each tenant's % of the total; `billedToTenant` is what the tenant paid for campaigns in the window (before GST). `meta.totals`: cost, messages (with change), cost per message, billed to tenants, and system messages not linked to a tenant.",
    query: costsQuerySchema, data: { type: "array", items: anyObject }, paginated: true,
  },
  {
    method: "get", path: `${MSG}/costs/export`, tag: HEALTH_TAG, auth: P(MESSAGING, VIEW),
    summary: "Export costs (CSV)", query: costsQuerySchema, csv: true,
  },

  // ---- Marketing (tenant app) ----
  {
    method: "get", path: `${MKT}/settings`, tag: MKT_TAG, auth: "tenant",
    summary: "Marketing status, daily limit, credit, price per message, opted-in customers",
    description: "Business owner (ADMIN) only. `audiences` lists the audience types for the form.", data: anyObject,
  },
  {
    method: "post", path: `${MKT}/campaigns/estimate`, tag: MKT_TAG, auth: "tenant",
    summary: "How many customers an audience reaches, and the price",
    description: "Only customers who opted in to WhatsApp offers are counted. Price = recipients x price per message, less credit, plus GST.",
    body: estimateCampaignSchema, data: anyObject,
  },
  {
    method: "get", path: `${MKT}/campaigns`, tag: MKT_TAG, auth: "tenant",
    summary: "My campaigns", query: tenantCampaignListQuerySchema, data: { type: "array", items: ref("Campaign") }, paginated: true,
  },
  {
    method: "post", path: `${MKT}/campaigns`, tag: MKT_TAG, auth: "tenant",
    summary: "Create a campaign (draft)",
    description: "`messageText` may use `{name}` for the customer's first name (not at the very start or end). `footerText` defaults to \"Reply STOP to opt out\". Audiences: ALL_OPTED_IN, INACTIVE (+audienceDays), BIRTHDAYS_THIS_WEEK, FREQUENT (+audienceMinVisits), NEW_CUSTOMERS (+audienceDays); `branchId` limits it to that branch's customers.",
    body: createCampaignSchema, status: 201, data: ref("Campaign"),
  },
  {
    method: "get", path: `${MKT}/campaigns/:campaignId`, tag: MKT_TAG, auth: "tenant",
    summary: "Campaign detail with checks", params: campaignIdParamSchema, data: ref("Campaign"),
  },
  {
    method: "patch", path: `${MKT}/campaigns/:campaignId`, tag: MKT_TAG, auth: "tenant",
    summary: "Edit a draft or rejected campaign", params: campaignIdParamSchema, body: updateCampaignSchema, data: ref("Campaign"),
  },
  {
    method: "post", path: `${MKT}/campaigns/:campaignId/submit`, tag: MKT_TAG, auth: "tenant",
    summary: "Submit for review",
    description: "Counts the audience (400 if nobody opted in), creates the WhatsApp template and sends it to Meta, then the campaign waits in Koowner's review queue. Send time must be at least 10 minutes ahead. Tenants on auto-approval are approved at once when every check passes.",
    params: campaignIdParamSchema, data: ref("Campaign"),
  },
  {
    method: "post", path: `${MKT}/campaigns/:campaignId/pay`, tag: MKT_TAG, auth: "tenant",
    summary: "Get the Razorpay payment link for an approved campaign",
    description: "Returns the existing link if there is one (200). When paid, the campaign is scheduled automatically.",
    params: campaignIdParamSchema, body: payCampaignSchema, status: 201, data: anyObject,
  },
  {
    method: "post", path: `${MKT}/campaigns/:campaignId/cancel`, tag: MKT_TAG, auth: "tenant",
    summary: "Cancel before sending", description: "Money paid comes back as credit (before GST).",
    params: campaignIdParamSchema, body: tenantCancelCampaignSchema, data: anyObject,
  },
  {
    method: "patch", path: `${MKT}/customers/:customerId/consent`, tag: MKT_TAG, auth: "tenant",
    summary: "Record a customer's WhatsApp marketing consent (opt in / opt out)",
    description: "Only opted-in customers get campaigns. A STOP reply on WhatsApp opts them out automatically.",
    params: customerIdParamSchema, body: customerConsentSchema, data: anyObject,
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
    { name: "Tenants", description: "Tenants (salon owners), their branches, notes and activity. Use these instead of the legacy `/admins` routes." },
    { name: "Branch subscriptions", description: "Plan changes, renewals, trial extensions and cancellations for one branch." },
    { name: "Payments" },
    { name: "Billing and collections", description: "Dues, payments, refunds, invoices (PDF), reminders and billing settings." },
    { name: "Plans and free trial", description: "Plans are subscribed to per branch, billed monthly or yearly." },
    { name: "Industries and feature flags", description: "Industry packs and the per-plan / per-industry feature matrix." },
    { name: "Razorpay (payment links and autopay)", description: "Needs RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET; 503 until they are set." },
    { name: "Dashboard", description: "MRR, tenants, churn, trials, revenue by industry and plan, at-risk tenants." },
    { name: "Onboarding", description: "Pipeline worked out from what each tenant has done; nudges by e-mail and WhatsApp." },
    { name: "Support tickets (staff)", description: "The super-admin ticket queue." },
    { name: "Support tickets (tenant app)", description: "Raised by business owners, managers and employees." },
    { name: "Messaging (WhatsApp)", description: "Meta Cloud API: templates, delivery analytics, settings." },
    { name: CMP_TAG, description: "The \"Needs review\" tab: WhatsApp campaigns submitted by tenants. Flow: tenant submits -> PENDING_REVIEW -> approve -> AWAITING_PAYMENT -> tenant pays (Razorpay link) or staff marks paid -> SCHEDULED -> sent at sendAt from Koowner's number." },
    { name: HEALTH_TAG, description: "Header cards, \"Tenant health\" and \"Costs\" tabs. Quality: GREEN / MEDIUM / LOW from failed and opted-out shares (LOW: 15%+ failed or 1.5%+ opt-outs; MEDIUM: 5%+ or 0.5%+)." },
    { name: MKT_TAG, description: "For the tenant app (business owner, ADMIN, only). Campaigns go to opted-in customers from Koowner's WhatsApp number; the owner pays per campaign after approval." },
    { name: "System", description: "System status and webhook events." },
    { name: "Webhooks", description: "Called by Razorpay and Meta, not by the frontend." },
    { name: "Danger zone", description: "View as tenant (read-only), export all data, delete a tenant." },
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
