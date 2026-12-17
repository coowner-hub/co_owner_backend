// Every action written to the audit log. Add new actions here, with a label for the UI.
export enum AuditAction {
  // Platform staff
  STAFF_CREATED = "STAFF_CREATED",
  STAFF_UPDATED = "STAFF_UPDATED",
  STAFF_ROLE_CHANGED = "STAFF_ROLE_CHANGED",
  STAFF_SUSPENDED = "STAFF_SUSPENDED",
  STAFF_ACTIVATED = "STAFF_ACTIVATED",

  // Tenants (admins)
  TENANT_CREATED = "TENANT_CREATED",
  TENANT_UPDATED = "TENANT_UPDATED",
  TENANT_SUSPENDED = "TENANT_SUSPENDED",
  TENANT_ACTIVATED = "TENANT_ACTIVATED",

  // Branches
  BRANCH_CREATED = "BRANCH_CREATED",
  BRANCH_UPDATED = "BRANCH_UPDATED",
  BRANCH_SUSPENDED = "BRANCH_SUSPENDED",
  BRANCH_ACTIVATED = "BRANCH_ACTIVATED",

  // Payments
  PAYMENT_VERIFIED = "PAYMENT_VERIFIED",
  PAYMENT_REJECTED = "PAYMENT_REJECTED",

  // Plans and free trial
  PLAN_CREATED = "PLAN_CREATED",
  PLAN_UPDATED = "PLAN_UPDATED",
  PLAN_ARCHIVED = "PLAN_ARCHIVED",
  PLAN_RESTORED = "PLAN_RESTORED",
  PLAN_DELETED = "PLAN_DELETED",
  TRIAL_SETTINGS_UPDATED = "TRIAL_SETTINGS_UPDATED",
  TRIAL_EXPIRED = "TRIAL_EXPIRED", // system action, no staff actor

  // Exports
  AUDIT_LOG_EXPORTED = "AUDIT_LOG_EXPORTED",
}

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  STAFF_CREATED: "Staff created",
  STAFF_UPDATED: "Staff updated",
  STAFF_ROLE_CHANGED: "Role change",
  STAFF_SUSPENDED: "Staff suspended",
  STAFF_ACTIVATED: "Staff activated",
  TENANT_CREATED: "Tenant created",
  TENANT_UPDATED: "Tenant updated",
  TENANT_SUSPENDED: "Suspend",
  TENANT_ACTIVATED: "Activate",
  BRANCH_CREATED: "Branch created",
  BRANCH_UPDATED: "Branch updated",
  BRANCH_SUSPENDED: "Branch suspended",
  BRANCH_ACTIVATED: "Branch activated",
  PAYMENT_VERIFIED: "Payment verified",
  PAYMENT_REJECTED: "Payment rejected",
  PLAN_CREATED: "Plan created",
  PLAN_UPDATED: "Plan updated",
  PLAN_ARCHIVED: "Plan archived",
  PLAN_RESTORED: "Plan restored",
  PLAN_DELETED: "Plan deleted",
  TRIAL_SETTINGS_UPDATED: "Trial settings changed",
  TRIAL_EXPIRED: "Trial expired",
  AUDIT_LOG_EXPORTED: "Export",
};

// Entity (table) names used in AuditLog.entity.
export enum AuditEntity {
  USER = "User",
  BRANCH = "Branch",
  SUBSCRIPTION_PAYMENT = "SubscriptionPayment",
  SUBSCRIPTION = "Subscription",
  PLAN = "Plan",
  TRIAL_SETTINGS = "TrialSettings",
  AUDIT_LOG = "AuditLog",
}
