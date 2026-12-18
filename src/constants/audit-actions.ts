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

  // Industries
  INDUSTRY_CREATED = "INDUSTRY_CREATED",
  INDUSTRY_UPDATED = "INDUSTRY_UPDATED",
  INDUSTRY_ARCHIVED = "INDUSTRY_ARCHIVED",
  INDUSTRY_RESTORED = "INDUSTRY_RESTORED",

  // Feature flags
  FLAG_CREATED = "FLAG_CREATED",
  FLAG_UPDATED = "FLAG_UPDATED",
  FLAG_RULE_CHANGED = "FLAG_RULE_CHANGED",
  FLAG_ROLLOUT_CHANGED = "FLAG_ROLLOUT_CHANGED",
  FLAG_ARCHIVED = "FLAG_ARCHIVED",
  FLAG_RESTORED = "FLAG_RESTORED",
  FLAG_OVERRIDE_SET = "FLAG_OVERRIDE_SET",
  FLAG_OVERRIDE_REMOVED = "FLAG_OVERRIDE_REMOVED",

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
  INDUSTRY_CREATED: "Industry created",
  INDUSTRY_UPDATED: "Industry updated",
  INDUSTRY_ARCHIVED: "Industry archived",
  INDUSTRY_RESTORED: "Industry restored",
  FLAG_CREATED: "Flag created",
  FLAG_UPDATED: "Flag change",
  FLAG_RULE_CHANGED: "Flag change",
  FLAG_ROLLOUT_CHANGED: "Flag change",
  FLAG_ARCHIVED: "Flag archived",
  FLAG_RESTORED: "Flag restored",
  FLAG_OVERRIDE_SET: "Flag override",
  FLAG_OVERRIDE_REMOVED: "Flag override removed",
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
  INDUSTRY = "Industry",
  FEATURE_FLAG = "FeatureFlag",
  AUDIT_LOG = "AuditLog",
}
