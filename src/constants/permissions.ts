import type { PlatformRole } from "../../generated/prisma/client.js";

// Areas of the platform-admin (super admin) panel.
export enum PermissionArea {
  DASHBOARD = "DASHBOARD",
  TENANTS = "TENANTS", // tenants, branches, onboarding
  BILLING = "BILLING", // plans, subscriptions, payments, collections
  MESSAGING = "MESSAGING", // WhatsApp templates, delivery, system health
  TICKETS = "TICKETS",
  FEATURE_FLAGS = "FEATURE_FLAGS", // industries and feature flags
  AUDIT_LOG = "AUDIT_LOG",
  STAFF = "STAFF", // platform staff and roles
}

// Levels are ordered: a higher level includes everything below it.
//   VIEW : read only
//   EDIT : create and update
//   FULL : also destructive or sensitive actions (suspend, delete, refund)
export enum PermissionLevel {
  NONE = "NONE",
  VIEW = "VIEW",
  EDIT = "EDIT",
  FULL = "FULL",
}

const LEVEL_RANK: Record<PermissionLevel, number> = {
  [PermissionLevel.NONE]: 0,
  [PermissionLevel.VIEW]: 1,
  [PermissionLevel.EDIT]: 2,
  [PermissionLevel.FULL]: 3,
};

export type PermissionMap = Record<PermissionArea, PermissionLevel>;

const { NONE, VIEW, EDIT, FULL } = PermissionLevel;

// The permission matrix for each platform role.
export const ROLE_PERMISSIONS: Record<PlatformRole, PermissionMap> = {
  SUPER_ADMIN: {
    DASHBOARD: FULL,
    TENANTS: FULL,
    BILLING: FULL,
    MESSAGING: FULL,
    TICKETS: FULL,
    FEATURE_FLAGS: FULL,
    AUDIT_LOG: FULL,
    STAFF: FULL,
  },
  FINANCE: {
    DASHBOARD: VIEW,
    TENANTS: EDIT,
    BILLING: FULL,
    MESSAGING: NONE,
    TICKETS: VIEW,
    FEATURE_FLAGS: NONE,
    AUDIT_LOG: VIEW,
    STAFF: NONE,
  },
  SUPPORT: {
    DASHBOARD: VIEW,
    TENANTS: EDIT,
    BILLING:  NONE,
    MESSAGING: EDIT,
    TICKETS: FULL,
    FEATURE_FLAGS: NONE,
    AUDIT_LOG: NONE,
    STAFF: NONE,
  },
  READ_ONLY: {
    DASHBOARD: VIEW,
    TENANTS: VIEW,
    BILLING: VIEW,
    MESSAGING: VIEW,
    TICKETS: VIEW,
    FEATURE_FLAGS: VIEW,
    AUDIT_LOG: VIEW,
    STAFF: NONE,
  },
};

const NO_PERMISSIONS = Object.fromEntries(
  Object.values(PermissionArea).map((area) => [area, NONE])
) as PermissionMap;

export const getPermissions = (
  platformRole: PlatformRole | null | undefined
): PermissionMap => {
  return platformRole ? ROLE_PERMISSIONS[platformRole] : NO_PERMISSIONS;
};

export const hasPermission = (
  platformRole: PlatformRole | null | undefined,
  area: PermissionArea,
  required: PermissionLevel
): boolean => {
  const granted = getPermissions(platformRole)[area];

  return LEVEL_RANK[granted] >= LEVEL_RANK[required];
};
