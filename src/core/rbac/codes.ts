/**
 * Permission codes checked by admin pages and APIs. Roles grant sets of codes;
 * a grant ending in `.*` covers a whole subtree and `*` covers everything.
 * Kept free of imports so CLI scripts can use it.
 */
export const PERMISSIONS = {
  ADMIN_ACCESS: 'admin.access',

  USERS_READ: 'admin.users.read',
  USERS_WRITE: 'admin.users.write',
  USERS_DELETE: 'admin.users.delete',

  CREDITS_READ: 'admin.credits.read',
  CREDITS_WRITE: 'admin.credits.write',

  SETTINGS_READ: 'admin.settings.read',
  SETTINGS_WRITE: 'admin.settings.write',

  ROLES_READ: 'admin.roles.read',
  ROLES_WRITE: 'admin.roles.write',
  ROLES_DELETE: 'admin.roles.delete',

  PERMISSIONS_READ: 'admin.permissions.read',
  PERMISSIONS_WRITE: 'admin.permissions.write',
  PERMISSIONS_DELETE: 'admin.permissions.delete',

  PROVIDERS_READ: 'admin.providers.read',
  PROVIDERS_WRITE: 'admin.providers.write',

  TEMPLATES_READ: 'admin.templates.read',
  TEMPLATES_WRITE: 'admin.templates.write',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

/** Whether a set of granted codes covers `code` (exact, an ancestor `.*`, or `*`). */
export function grants(granted: ReadonlySet<string>, code: string): boolean {
  if (granted.has('*') || granted.has(code)) return true;
  const parts = code.split('.');
  for (let depth = parts.length - 1; depth > 0; depth--) {
    if (granted.has(`${parts.slice(0, depth).join('.')}.*`)) return true;
  }
  return false;
}
