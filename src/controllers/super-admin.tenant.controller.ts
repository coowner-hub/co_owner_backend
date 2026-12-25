import type { Request } from "express";

import asyncHandler from "../utils/async-handler.js";
import sendResponse from "../utils/api-response.js";
import HttpStatus from "../constants/http-status.js";
import { AuditAction, AuditEntity } from "../constants/audit-actions.js";
import UnauthorizedError from "../utils/errors/unauthorized-error.js";
import {
  auditBranchAction,
  auditTenantAction,
  getAuditContext,
  listAuditLogs,
  recordAudit,
} from "../services/audit-log.service.js";
import { createAdmin, updateAdmin } from "../services/super-admin.admin.service.js";
import { retireAutopay } from "../services/razorpay-billing.service.js";
import { createBranch, updateBranchService } from "../services/super-admin.branch.service.js";
import {
  activateTenant,
  activateTenantBranch,
  addTenantNote,
  assertTenantExists,
  exportTenantsCsv,
  getTenantBranchDetail,
  getTenantDetail,
  getTenantSummary,
  listTenantBranches,
  listTenantNotes,
  listTenantCities,
  listTenantPayments,
  listTenants,
  resetTenantPassword,
  suspendTenant,
  suspendTenantBranch,
} from "../services/super-admin.tenant.service.js";
import {
  cancelScheduledChange,
  cancelSubscription,
  changePlan,
  extendTrial,
  quotePlanChange,
  renewSubscription,
  resumeSubscription,
} from "../services/super-admin.subscription.service.js";
import type { CreateAdminBody, UpdateAdminBody } from "../schemas/super-admin.admin.schema.js";
import type { CreateBranchBody, UpdateBranchBody } from "../schemas/super-admin.branch.schema.js";
import type {
  CancelSubscriptionBody,
  ChangePlanBody,
  ExtendTrialBody,
  PlanQuoteQuery,
  RenewSubscriptionBody,
  ResetTenantPasswordBody,
  TenantExportQuery,
  TenantListQuery,
  TenantNoteBody,
  TenantPageQuery,
  TenantCitiesQuery,
  TenantPaymentsQuery,
  TenantStatusBody,
} from "../schemas/super-admin.tenant.schema.js";

const adminIdParam = (req: Request) => (req.params as { adminId: string }).adminId;
const branchIdParam = (req: Request) => (req.params as { branchId: string }).branchId;

const actorId = (req: Request) => {
  if (!req.user) throw new UnauthorizedError("Authentication required");
  return req.user.id;
};

// ---- Tenants ----

export const listTenantsController = asyncHandler(async (req, res) => {
  const result = await listTenants(req.query as unknown as TenantListQuery);

  sendResponse(res, HttpStatus.OK, {
    message: "Tenants fetched successfully",
    data: result.items,
    meta: { ...result.meta },
  });
});

export const tenantSummaryController = asyncHandler(async (_req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Tenant summary fetched successfully",
    data: await getTenantSummary(),
  });
});

export const tenantCitiesController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Cities fetched successfully",
    data: await listTenantCities(req.query as unknown as TenantCitiesQuery),
  });
});

export const exportTenantsController = asyncHandler(async (req, res) => {
  const query = req.query as unknown as TenantExportQuery;
  const { csv, rowCount } = await exportTenantsCsv(query);

  await recordAudit(getAuditContext(req), {
    action: AuditAction.TENANTS_EXPORTED,
    entity: AuditEntity.USER,
    targetLabel: "Tenant list",
    summary: `${rowCount} tenant(s) exported`,
    metadata: { filters: query },
  });

  const fileName = `tenants-${new Date().toISOString().slice(0, 10)}.csv`;

  res
    .status(HttpStatus.OK)
    .setHeader("Content-Type", "text/csv; charset=utf-8")
    .setHeader("Content-Disposition", `attachment; filename="${fileName}"`)
    .send(csv);
});

export const createTenantController = asyncHandler(async (req, res) => {
  const result = await createAdmin(req.body as CreateAdminBody, actorId(req));

  await auditTenantAction(getAuditContext(req), AuditAction.TENANT_CREATED, result.admin.id, {
    summary: `Plan ${result.plan.name}, first branch ${result.branch.name}`,
  });

  sendResponse(res, HttpStatus.CREATED, {
    message: "Tenant and first branch created successfully",
    data: result,
  });
});

export const getTenantController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Tenant fetched successfully",
    data: await getTenantDetail(adminIdParam(req)),
  });
});

export const updateTenantController = asyncHandler(async (req, res) => {
  const adminId = adminIdParam(req);
  const body = req.body as UpdateAdminBody;
  const result = await updateAdmin(adminId, body);

  await auditTenantAction(getAuditContext(req), AuditAction.TENANT_UPDATED, adminId, {
    summary: `Updated ${Object.keys(body).join(", ")}`,
  });

  sendResponse(res, HttpStatus.OK, {
    message: "Tenant updated successfully",
    data: result,
  });
});

export const suspendTenantController = asyncHandler(async (req, res) => {
  const adminId = adminIdParam(req);
  const { reason } = req.body as TenantStatusBody;
  const result = await suspendTenant(adminId, reason);

  await auditTenantAction(getAuditContext(req), AuditAction.TENANT_SUSPENDED, adminId, {
    summary: reason,
    metadata: { revokedSessions: result.revokedSessions },
  });

  sendResponse(res, HttpStatus.OK, {
    message: "Tenant suspended. The owner and all branch staff are signed out and blocked",
    data: result,
  });
});

export const activateTenantController = asyncHandler(async (req, res) => {
  const adminId = adminIdParam(req);
  const { reason } = req.body as TenantStatusBody;
  const result = await activateTenant(adminId, reason);

  await auditTenantAction(getAuditContext(req), AuditAction.TENANT_ACTIVATED, adminId, { summary: reason });

  sendResponse(res, HttpStatus.OK, {
    message: "Tenant activated",
    data: result,
  });
});

export const resetTenantPasswordController = asyncHandler(async (req, res) => {
  const adminId = adminIdParam(req);
  const result = await resetTenantPassword(adminId, req.body as ResetTenantPasswordBody);

  // The password itself is never written to the audit log.
  await auditTenantAction(getAuditContext(req), AuditAction.TENANT_PASSWORD_RESET, adminId, {
    summary: result.generated ? "Temporary password generated" : "Temporary password set",
    metadata: { revokedSessions: result.revokedSessions },
  });

  res.setHeader("Cache-Control", "no-store");

  sendResponse(res, HttpStatus.OK, {
    message: "Temporary password set. Share it with the owner; it is shown only once",
    data: result,
  });
});

export const tenantPaymentsController = asyncHandler(async (req, res) => {
  const result = await listTenantPayments(adminIdParam(req), req.query as unknown as TenantPaymentsQuery);

  sendResponse(res, HttpStatus.OK, {
    message: "Payments fetched successfully",
    data: result.items,
    meta: { ...result.meta },
  });
});

export const tenantActivityController = asyncHandler(async (req, res) => {
  const adminId = adminIdParam(req);
  await assertTenantExists(adminId);

  const query = req.query as unknown as TenantPageQuery;
  const result = await listAuditLogs({ adminId, page: query.page, limit: query.limit });

  sendResponse(res, HttpStatus.OK, {
    message: "Tenant activity fetched successfully",
    data: result.items,
    meta: { ...result.meta },
  });
});

export const listTenantNotesController = asyncHandler(async (req, res) => {
  const result = await listTenantNotes(adminIdParam(req), req.query as unknown as TenantPageQuery);

  sendResponse(res, HttpStatus.OK, {
    message: "Notes fetched successfully",
    data: result.items,
    meta: { ...result.meta },
  });
});

export const addTenantNoteController = asyncHandler(async (req, res) => {
  const adminId = adminIdParam(req);
  const { body } = req.body as TenantNoteBody;
  const { tenant, note } = await addTenantNote(adminId, actorId(req), body);

  await recordAudit(getAuditContext(req), {
    action: AuditAction.TENANT_NOTE_ADDED,
    entity: AuditEntity.TENANT_NOTE,
    entityId: note.id,
    adminId,
    targetLabel: tenant.adminProfile?.businessName ?? tenant.name,
    summary: body.length > 120 ? `${body.slice(0, 117)}...` : body,
  });

  sendResponse(res, HttpStatus.CREATED, {
    message: "Note added",
    data: note,
  });
});

// ---- Branches ----

export const listTenantBranchesController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Branches fetched successfully",
    data: await listTenantBranches(adminIdParam(req)),
  });
});

export const createTenantBranchController = asyncHandler(async (req, res) => {
  const result = await createBranch(adminIdParam(req), req.body as CreateBranchBody, actorId(req));

  await auditBranchAction(getAuditContext(req), AuditAction.BRANCH_CREATED, result.branch.id, {
    summary: `Plan ${result.plan.name}`,
  });

  sendResponse(res, HttpStatus.CREATED, {
    message: "Branch created successfully",
    data: result,
  });
});

export const getTenantBranchController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Branch fetched successfully",
    data: await getTenantBranchDetail(branchIdParam(req)),
  });
});

export const updateTenantBranchController = asyncHandler(async (req, res) => {
  const branchId = branchIdParam(req);
  const body = req.body as UpdateBranchBody;
  const result = await updateBranchService(branchId, body);

  await auditBranchAction(getAuditContext(req), AuditAction.BRANCH_UPDATED, branchId, {
    summary: `Updated ${Object.keys(body).join(", ")}`,
  });

  sendResponse(res, HttpStatus.OK, {
    message: "Branch updated successfully",
    data: result,
  });
});

export const suspendTenantBranchController = asyncHandler(async (req, res) => {
  const branchId = branchIdParam(req);
  const { reason } = req.body as TenantStatusBody;
  const branch = await suspendTenantBranch(branchId);

  await auditBranchAction(getAuditContext(req), AuditAction.BRANCH_SUSPENDED, branchId, { summary: reason });

  sendResponse(res, HttpStatus.OK, {
    message: "Branch suspended",
    data: branch,
  });
});

export const activateTenantBranchController = asyncHandler(async (req, res) => {
  const branchId = branchIdParam(req);
  const { reason } = req.body as TenantStatusBody;
  const branch = await activateTenantBranch(branchId);

  await auditBranchAction(getAuditContext(req), AuditAction.BRANCH_ACTIVATED, branchId, { summary: reason });

  sendResponse(res, HttpStatus.OK, {
    message:
      branch.status === "ACTIVE"
        ? "Branch activated"
        : "Branch unsuspended, but it has no running plan or trial, so it stays inactive",
    data: branch,
  });
});

// ---- Branch subscription ----

export const quotePlanChangeController = asyncHandler(async (req, res) => {
  sendResponse(res, HttpStatus.OK, {
    message: "Plan change preview",
    data: await quotePlanChange(branchIdParam(req), req.query as unknown as PlanQuoteQuery),
  });
});

export const changePlanController = asyncHandler(async (req, res) => {
  const branchId = branchIdParam(req);
  const result = await changePlan(branchId, req.body as ChangePlanBody, actorId(req));
  const { quote } = result;

  const action =
    result.outcome === "SCHEDULED" ? AuditAction.SUBSCRIPTION_CHANGE_SCHEDULED : AuditAction.SUBSCRIPTION_CHANGED;

  await auditBranchAction(getAuditContext(req), action, branchId, {
    summary:
      `${quote.changeType.replace("_", " ").toLowerCase()} to ${quote.newPlan.name} (${quote.billingCycle.toLowerCase()})` +
      (result.outcome === "SCHEDULED"
        ? ` at period end`
        : `, due ${quote.newPlan.currency} ${quote.amountDue.toString()}` +
          (result.outcome === "PAYMENT_PENDING" ? ", payment pending" : "")),
    changes: {
      plan: { from: quote.current?.plan.code ?? null, to: quote.newPlan.code },
      billingCycle: { from: quote.current?.billingCycle ?? null, to: quote.billingCycle },
    },
    metadata: {
      outcome: result.outcome,
      prorationCredit: quote.prorationCredit.toString(),
      amountDue: quote.amountDue.toString(),
      subscriptionId: result.subscription?.id ?? null,
    },
  });

  const messages = {
    SCHEDULED: "Plan change scheduled. The next renewal uses the new plan",
    ACTIVATED: "Plan changed. The new plan is active now",
    PAYMENT_PENDING: "Plan change created. It starts when the payment is verified",
  } as const;

  // An autopay mandate was set up for the old plan's amount: stop it.
  const autopay = await retireAutopay(branchId, `Plan changed to ${quote.newPlan.name} (${quote.billingCycle.toLowerCase()})`);

  sendResponse(res, HttpStatus.OK, {
    message: messages[result.outcome] + (autopay?.cancelled ? ". Autopay was cancelled; set it up again for the new plan" : ""),
    data: {
      outcome: result.outcome,
      quote,
      subscription: result.subscription,
      payment: result.payment,
      autopay,
    },
  });
});

export const cancelScheduledChangeController = asyncHandler(async (req, res) => {
  const branchId = branchIdParam(req);
  const result = await cancelScheduledChange(branchId);

  await auditBranchAction(getAuditContext(req), AuditAction.SUBSCRIPTION_SCHEDULED_CHANGE_CANCELLED, branchId, {
    summary: `Scheduled change to ${result.cancelled.plan.name} cancelled`,
  });

  sendResponse(res, HttpStatus.OK, {
    message: "Scheduled plan change cancelled",
    data: result.cancelled,
  });
});

export const renewSubscriptionController = asyncHandler(async (req, res) => {
  const branchId = branchIdParam(req);
  const result = await renewSubscription(branchId, req.body as RenewSubscriptionBody, actorId(req));

  await auditBranchAction(getAuditContext(req), AuditAction.SUBSCRIPTION_RENEWED, branchId, {
    summary:
      `${result.plan.name}, ${result.subscription.billingCycle.toLowerCase()}` +
      (result.changeType !== "RENEWAL" ? ` (${result.changeType.replace("_", " ").toLowerCase()})` : "") +
      (result.outcome === "PAYMENT_PENDING" ? ", payment pending" : ""),
    metadata: { outcome: result.outcome, subscriptionId: result.subscription.id },
  });

  sendResponse(res, HttpStatus.OK, {
    message:
      result.outcome === "ACTIVATED"
        ? "Renewed. The next period is paid"
        : "Renewal created. It counts once the payment is verified",
    data: {
      outcome: result.outcome,
      changeType: result.changeType,
      plan: result.plan,
      subscription: result.subscription,
      payment: result.payment,
    },
  });
});

export const extendTrialController = asyncHandler(async (req, res) => {
  const branchId = branchIdParam(req);
  const body = req.body as ExtendTrialBody;
  const result = await extendTrial(branchId, body);

  await auditBranchAction(getAuditContext(req), AuditAction.TRIAL_EXTENDED, branchId, {
    summary: `+${body.days} day(s)${result.reopened ? " (reopened)" : ""}: ${body.reason}`,
    changes: { endsAt: { from: result.previousEndsAt, to: result.subscription.endsAt } },
  });

  sendResponse(res, HttpStatus.OK, {
    message: result.reopened ? "Trial reopened" : "Trial extended",
    data: {
      subscription: result.subscription,
      addedDays: result.addedDays,
      totalDays: result.totalDays,
      reopened: result.reopened,
    },
  });
});

export const cancelSubscriptionController = asyncHandler(async (req, res) => {
  const branchId = branchIdParam(req);
  const body = req.body as CancelSubscriptionBody;
  const result = await cancelSubscription(branchId, body);

  await auditBranchAction(
    getAuditContext(req),
    body.when === "NOW" ? AuditAction.SUBSCRIPTION_CANCELLED : AuditAction.SUBSCRIPTION_CANCEL_SCHEDULED,
    branchId,
    { summary: body.reason, metadata: { cancelled: result.cancelled, endsAt: result.endsAt } }
  );

  // No renewal is wanted any more: stop autopay too.
  const autopay = await retireAutopay(branchId, `Subscription cancelled: ${body.reason}`);

  sendResponse(res, HttpStatus.OK, {
    message:
      body.when === "NOW"
        ? "Subscription cancelled. The branch is now inactive"
        : "Subscription will end at the end of the current period",
    data: { when: result.when, endsAt: result.endsAt, cancelled: result.cancelled, autopay },
  });
});

export const resumeSubscriptionController = asyncHandler(async (req, res) => {
  const branchId = branchIdParam(req);
  const result = await resumeSubscription(branchId);

  await auditBranchAction(getAuditContext(req), AuditAction.SUBSCRIPTION_RESUMED, branchId);

  sendResponse(res, HttpStatus.OK, {
    message: "Cancellation removed. The subscription continues",
    data: result.subscription,
  });
});
