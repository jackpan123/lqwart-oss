import { redirect } from '@/core/i18n/navigation';
import { getSignUser } from '@/shared/models/user';
import {
  hasAllPermissions,
  hasAnyPermission,
  hasAnyRole,
  hasPermission,
  hasRole,
} from '@/shared/services/rbac';

import { PERMISSIONS } from './codes';

export { PERMISSIONS, type PermissionCode } from './codes';

/** Thrown when the signed-in user lacks a required permission or role. */
export class PermissionDeniedError extends Error {
  constructor(message = 'Permission denied') {
    super(message);
    this.name = 'PermissionDeniedError';
  }
}

type GuardOptions = { redirectUrl?: string; locale?: string };

/**
 * Shared guard: resolves the signed-in user and runs `check`. On failure it
 * redirects (when `redirectUrl` is given) and otherwise throws.
 */
async function guard(
  check: (userId: string) => Promise<boolean>,
  denial: string,
  { redirectUrl, locale }: GuardOptions
): Promise<void> {
  const user = await getSignUser();
  const allowed = user ? await check(user.id) : false;
  if (allowed) return;
  if (redirectUrl) redirect({ href: redirectUrl, locale: locale ?? '' });
  throw new PermissionDeniedError(user ? denial : 'User not authenticated');
}

export async function canAccessAdmin(userId: string): Promise<boolean> {
  return hasPermission(userId, PERMISSIONS.ADMIN_ACCESS);
}

export function requirePermission({ code, ...opts }: { code: string } & GuardOptions) {
  return guard((id) => hasPermission(id, code), `Permission required: ${code}`, opts);
}

export function requireAnyPermission({ codes, ...opts }: { codes: string[] } & GuardOptions) {
  return guard(
    (id) => hasAnyPermission(id, codes),
    `One of these permissions is required: ${codes.join(', ')}`,
    opts
  );
}

export function requireAllPermissions({ codes, ...opts }: { codes: string[] } & GuardOptions) {
  return guard(
    (id) => hasAllPermissions(id, codes),
    `All of these permissions are required: ${codes.join(', ')}`,
    opts
  );
}

export function requireRole({ roleName, ...opts }: { roleName: string } & GuardOptions) {
  return guard((id) => hasRole(id, roleName), `Role required: ${roleName}`, opts);
}

export function requireAnyRole({ roleNames, ...opts }: { roleNames: string[] } & GuardOptions) {
  return guard(
    (id) => hasAnyRole(id, roleNames),
    `One of these roles is required: ${roleNames.join(', ')}`,
    opts
  );
}

/** Sends signed-out users to sign-in and users without admin access to `redirectUrl`. */
export async function requireAdminAccess({ redirectUrl, locale }: GuardOptions): Promise<void> {
  const user = await getSignUser();
  if (!user) {
    redirect({ href: '/sign-in', locale: locale ?? '' });
    return;
  }
  if (!(await canAccessAdmin(user.id))) {
    redirect({ href: redirectUrl ?? '', locale: locale ?? '' });
  }
}

/** The signed-in user if they hold `code`, otherwise null. */
export async function getCurrentUserWithPermission({
  code,
}: {
  code: string;
  locale?: string;
}): Promise<{ id: string; email: string; name: string } | null> {
  const user = await getSignUser();
  if (!user) return null;
  return (await hasPermission(user.id, code)) ? user : null;
}

/** Whether the signed-in user holds any of `codes`. */
export async function checkPageAccess({ codes }: { codes: string[]; locale?: string }): Promise<boolean> {
  const user = await getSignUser();
  return user ? hasAnyPermission(user.id, codes) : false;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Wraps a route handler so it runs only for users holding `code`. */
export function withPermission<T extends (...args: any[]) => any>(
  handler: T,
  { code, locale }: { code: string; locale?: string }
): T {
  return (async (...args: Parameters<T>) => {
    await requirePermission({ code, locale });
    return handler(...args);
  }) as T;
}

/** Wraps a route handler so it runs only for users with `roleName`. */
export function withRole<T extends (...args: any[]) => any>(
  handler: T,
  { roleName, locale }: { roleName: string; locale?: string }
): T {
  return (async (...args: Parameters<T>) => {
    await requireRole({ roleName, locale });
    return handler(...args);
  }) as T;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
