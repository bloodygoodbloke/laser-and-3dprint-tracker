export const WORKSPACE_ROLES = ["Owner", "Staff"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const PERMISSIONS = {
  WORKSPACE_READ: "workspace:read",
  WORKSPACE_MANAGE: "workspace:manage",
  MEMBERS_READ: "members:read",
  MEMBERS_MANAGE: "members:manage",
  OPERATIONS_READ: "operations:read",
  OPERATIONS_MANAGE: "operations:manage",
  SETTINGS_MANAGE: "settings:manage",
  FINANCIAL_READ: "financial:read",
  BACKUPS_MANAGE: "backups:manage",
  INTEGRATIONS_MANAGE: "integrations:manage",
} as const;

export type WorkspacePermission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

const rolePermissions: Record<WorkspaceRole, readonly WorkspacePermission[]> = {
  Owner: Object.values(PERMISSIONS),
  Staff: [
    PERMISSIONS.WORKSPACE_READ,
    PERMISSIONS.OPERATIONS_READ,
    PERMISSIONS.OPERATIONS_MANAGE,
  ],
};

export const isWorkspaceRole = (value: string): value is WorkspaceRole =>
  WORKSPACE_ROLES.includes(value as WorkspaceRole);

export const permissionsForRole = (role: string): readonly WorkspacePermission[] =>
  isWorkspaceRole(role) ? rolePermissions[role] : [];
