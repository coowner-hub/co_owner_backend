
export enum UserRole {
  SUPER_ADMIN = "SUPER_ADMIN",
  ADMIN = "ADMIN",
  MANAGER = "MANAGER",
  EMPLOYEE = "EMPLOYEE",
}

// Roles allowed to manage the organization
export const ORGANIZATION_ADMIN_ROLES: UserRole[] = [
  UserRole.ADMIN,
];

// Roles allowed to manage branch operations
export const BRANCH_MANAGEMENT_ROLES: UserRole[] = [
  UserRole.ADMIN,
  UserRole.MANAGER,
];

// Roles allowed to access employee management
export const EMPLOYEE_MANAGEMENT_ROLES: UserRole[] = [
  UserRole.ADMIN,
  UserRole.MANAGER,
];

// All available roles
export const ALL_USER_ROLES: UserRole[] = Object.values(UserRole);
