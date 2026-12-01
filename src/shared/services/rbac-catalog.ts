import { grants, PERMISSIONS } from '@/core/rbac/codes';

export interface PermissionSeed {
  code: string;
  resource: string;
  action: string;
  title: string;
  description: string;
}

export interface RoleSeed {
  name: string;
  title: string;
  description: string;
  sort: number;
  /** Permission codes; `x.*` and `*` are expanded when seeding. */
  grants: string[];
}

const RESOURCE_LABELS: Record<string, string> = {
  users: 'users',
  credits: 'credits',
  settings: 'settings',
  roles: 'roles',
  permissions: 'permissions',
  providers: 'provider routing',
  templates: 'templates',
};

const ACTION_LABELS: Record<string, string> = { read: 'View', write: 'Edit', delete: 'Delete' };

function describe(code: string): PermissionSeed {
  if (code === PERMISSIONS.ADMIN_ACCESS) {
    return { code, resource: 'admin', action: 'access', title: 'Open the admin console', description: code };
  }
  const [, resource, action] = code.split('.');
  const label = RESOURCE_LABELS[resource] ?? resource;
  return { code, resource, action, title: `${ACTION_LABELS[action] ?? action} ${label}`, description: code };
}

/** Every permission row the app knows, plus the catch-all `*`. */
export const PERMISSION_SEEDS: PermissionSeed[] = [
  ...Object.values(PERMISSIONS).map(describe),
  { code: '*', resource: 'all', action: 'all', title: 'Everything', description: 'Grants every permission' },
];

const READ_ONLY = Object.values(PERMISSIONS).filter((code) => code.endsWith('.read'));

/** Roles created by `pnpm rbac:init`. Existing roles keep their custom edits except permissions. */
export const ROLE_SEEDS: RoleSeed[] = [
  {
    name: 'super_admin',
    title: 'Super admin',
    description: 'Every permission, including roles and settings',
    sort: 1,
    grants: ['*'],
  },
  {
    name: 'admin',
    title: 'Admin',
    description: 'Runs the service day to day; cannot change roles or settings',
    sort: 2,
    grants: [
      PERMISSIONS.ADMIN_ACCESS,
      'admin.users.*',
      'admin.credits.*',
      'admin.providers.*',
      'admin.templates.*',
      PERMISSIONS.SETTINGS_READ,
      PERMISSIONS.ROLES_READ,
      PERMISSIONS.PERMISSIONS_READ,
    ],
  },
  {
    name: 'editor',
    title: 'Editor',
    description: 'Maintains creation templates',
    sort: 3,
    grants: [PERMISSIONS.ADMIN_ACCESS, 'admin.templates.*'],
  },
  {
    name: 'viewer',
    title: 'Viewer',
    description: 'Read-only access to the admin console',
    sort: 4,
    grants: [PERMISSIONS.ADMIN_ACCESS, ...READ_ONLY],
  },
];

/** The concrete permission codes a list of grants covers. `*` maps to the `*` row itself. */
export function expandGrants(granted: string[], known: string[] = PERMISSION_SEEDS.map((p) => p.code)): string[] {
  if (granted.includes('*')) return ['*'];
  const set = new Set(granted);
  return known.filter((code) => code !== '*' && grants(set, code));
}
