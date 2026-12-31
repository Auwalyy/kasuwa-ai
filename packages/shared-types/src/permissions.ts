export const BUSINESS_ROLES = [
  'owner',
  'admin',
  'manager',
  'sales_agent',
  'support_agent',
  'viewer',
] as const;
export type BusinessRole = (typeof BUSINESS_ROLES)[number];

export const ROLE_LABELS: Record<BusinessRole, string> = {
  owner: 'Business Owner',
  admin: 'Business Admin',
  manager: 'Manager',
  sales_agent: 'Sales Agent',
  support_agent: 'Support Agent',
  viewer: 'Viewer',
};

/**
 * Only permissions that an implemented endpoint enforces are listed here.
 * Each new module adds its own permissions together with its routes.
 */
export const PERMISSIONS = [
  'business:read',
  'business:update',
  'team:read',
  'team:invite',
  'team:manage',
  'audit:read',
  'customers:read',
  'customers:write',
  /** Import, export and delete. */
  'customers:manage',
  'products:read',
  'products:write',
  'orders:read',
  'orders:write',
  'conversations:read',
  /** Reply, add notes, assign and resolve. */
  'conversations:write',
  /** Record money received or returned outside a payment provider. */
  'payments:record',
  /** See agents and their activity, and ask team agents. Tools still need their own permission. */
  'agents:read',
  /** Create, change, test, activate and pause agents. */
  'agents:write',
  'knowledge:read',
  'knowledge:write',
  /** See automations and what they did. */
  'automations:read',
  /** Create, change, activate, pause and delete automations. */
  'automations:write',
  'tasks:manage',
  /** See the figures of the whole business, with AI costs. */
  'reports:read',
  /** Connect channels and see their settings. */
  'integrations:manage',
  /** Decide which account receives the money of customers. For owners only. */
  'payments:connect',
  /** See and choose the plan of the business, and pay for it. */
  'billing:manage',
  /** Take all data along, delete old messages or the whole business. For owners only. */
  'business:close',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<BusinessRole, readonly Permission[]> = {
  owner: PERMISSIONS,
  admin: PERMISSIONS.filter((p) => p !== 'payments:connect' && p !== 'business:close'),
  manager: [
    'business:read',
    'team:read',
    'customers:read',
    'customers:write',
    'customers:manage',
    'products:read',
    'products:write',
    'orders:read',
    'orders:write',
    'conversations:read',
    'conversations:write',
    'payments:record',
    'agents:read',
    'agents:write',
    'knowledge:read',
    'knowledge:write',
    'automations:read',
    'automations:write',
    'tasks:manage',
    'reports:read',
  ],
  sales_agent: [
    'business:read',
    'team:read',
    'customers:read',
    'customers:write',
    'products:read',
    'orders:read',
    'orders:write',
    'conversations:read',
    'conversations:write',
    'agents:read',
    'knowledge:read',
    'tasks:manage',
  ],
  support_agent: [
    'business:read',
    'team:read',
    'customers:read',
    'customers:write',
    'products:read',
    'orders:read',
    'conversations:read',
    'conversations:write',
    'agents:read',
    'knowledge:read',
    'tasks:manage',
  ],
  viewer: ['business:read', 'customers:read', 'products:read', 'orders:read', 'conversations:read'],
};

const ROLE_RANK: Record<BusinessRole, number> = {
  owner: 100,
  admin: 80,
  manager: 60,
  sales_agent: 40,
  support_agent: 40,
  viewer: 20,
};

export function permissionsForRole(role: BusinessRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function roleHasPermission(role: BusinessRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** Owners may grant any role. Everyone else may only grant roles strictly below their own. */
export function canGrantRole(actor: BusinessRole, target: BusinessRole): boolean {
  return actor === 'owner' || ROLE_RANK[target] < ROLE_RANK[actor];
}

/** Owners may manage anyone. Everyone else may only manage members strictly below them. */
export function canManageMember(actor: BusinessRole, memberRole: BusinessRole): boolean {
  return actor === 'owner' || ROLE_RANK[memberRole] < ROLE_RANK[actor];
}
