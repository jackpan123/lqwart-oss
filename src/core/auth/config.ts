import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { oneTap, organization } from 'better-auth/plugins';
import { getLocale } from 'next-intl/server';

import { db } from '@/core/db';
import { envConfigs } from '@/config';
import * as schema from '@/config/db/schema';
import { resetPasswordEmail, verifyEmail, workspaceInvitationEmail } from '@/shared/blocks/email/templates';
import {
  getCookieFromCtx,
  getHeaderValue,
  guessLocaleFromAcceptLanguage,
} from '@/shared/lib/cookie';
import { isCloudflareWorker } from '@/shared/lib/env';
import { getUuid } from '@/shared/lib/hash';
import { getClientIp } from '@/shared/lib/ip';
import { grantCreditsForNewUser } from '@/shared/models/credit';
import {
  returnWorkspaceCreditsToOwner,
  WorkspaceCreditsError,
} from '@/shared/models/workspace-credits';
import { getEmailService } from '@/shared/services/email';
import { grantRoleForNewUser } from '@/shared/services/rbac';

import {
  getSocialProviders as buildSocialProviders,
  isSocialProviderConfigured,
} from './social-providers';

type Settings = Record<string, string>;

/* ------------------------------------------------------------------ */
/* Email helpers                                                       */
/* ------------------------------------------------------------------ */

/** Per-address cooldown so repeated clicks (or retries) do not resend mail. */
const EMAIL_COOLDOWN_MS = 60_000;
const lastSent = { verify: new Map<string, number>(), reset: new Map<string, number>() };

function coolingDown(kind: keyof typeof lastSent, email?: string | null): boolean {
  const key = (email ?? '').toLowerCase();
  if (!key) return false;
  const now = Date.now();
  if (now - (lastSent[kind].get(key) ?? 0) < EMAIL_COOLDOWN_MS) return true;
  lastSent[kind].set(key, now);
  return false;
}

function logoUrl(): string {
  const logo = envConfigs.app_logo ?? '';
  if (logo.startsWith('http')) return logo;
  return `${envConfigs.app_url}${logo.startsWith('/') ? '' : '/'}${logo}`;
}

/**
 * Sends one email and throws when the provider reports failure (the Resend
 * adapter returns `success: false` instead of throwing).
 */
async function deliver(
  settings: Settings,
  message: { to: string; subject: string; html?: string; text?: string }
) {
  const service = await getEmailService(settings);
  const result = await service.sendEmail(message);
  if (!result?.success) throw new Error(result?.error || 'email provider returned failure');
}

/* ------------------------------------------------------------------ */
/* Sign-up context                                                     */
/* ------------------------------------------------------------------ */

/** Records IP, locale and first-touch utm_source on a user being created. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function captureSignupContext(user: any, ctx: any) {
  try {
    const ip = await getClientIp();
    if (ip) user.ip = ip;

    const locale =
      getCookieFromCtx(ctx, 'NEXT_LOCALE') ||
      guessLocaleFromAcceptLanguage(getHeaderValue(ctx, 'accept-language')) ||
      (await getLocale());
    if (typeof locale === 'string' && locale) user.locale = locale.slice(0, 20);

    if (!user.utmSource) {
      const raw = getCookieFromCtx(ctx, 'utm_source');
      if (typeof raw === 'string' && raw) {
        const clean = decodeURIComponent(raw).trim().replace(/[^\w\-.:]/g, '').slice(0, 100);
        if (clean) user.utmSource = clean;
      }
    }
  } catch {
    // Best effort: never block sign-up on analytics fields.
  }
  return user;
}

/** Welcome credits and the default role. Each step fails independently. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function onUserCreated(user: any) {
  if (!user?.id) {
    console.error('[auth] created user has no id', user);
    return;
  }
  await grantCreditsForNewUser(user).catch((e) =>
    console.error(`[auth] welcome credits failed for user ${user.id}`, e)
  );
  await grantRoleForNewUser(user).catch((e) =>
    console.error(`[auth] default role failed for user ${user.id}`, e)
  );
}

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

const stringField = { type: 'string', input: false, required: false, defaultValue: '' } as const;

/** Options that need no database or settings (safe to evaluate at build time). */
const baseOptions = {
  appName: envConfigs.app_name,
  baseURL: envConfigs.auth_url,
  secret: envConfigs.auth_secret,
  trustedOrigins: envConfigs.app_url ? [envConfigs.app_url] : [],
  // Automated test environments sign up at machine speed; they opt out explicitly.
  ...(process.env.AUTH_RATE_LIMIT_DISABLED === '1' ? { rateLimit: { enabled: false } } : {}),
  user: {
    // Extra user columns written by the server (never accepted from input).
    additionalFields: { utmSource: stringField, ip: stringField, locale: stringField },
  },
  advanced: { database: { generateId: () => getUuid() } },
  // A signed cookie cache keeps most requests from reading the session table.
  session: { cookieCache: { enabled: true, maxAge: 5 * 60 } },
  emailAndPassword: { enabled: true },
  logger: { disabled: true, verboseLogging: false },
};

export async function getAuthOptions(settings: Settings) {
  const verifyEmails = settings.email_verification_enabled === 'true' && !!settings.resend_api_key;
  // Workers always get the adapter (the DSN comes from the Hyperdrive binding);
  // elsewhere a database URL is required. Builds without either never connect.
  const database =
    envConfigs.database_url || isCloudflareWorker
      ? drizzleAdapter(db(), { provider: getDatabaseProvider(envConfigs.database_provider), schema })
      : null;

  return {
    ...baseOptions,
    database,
    databaseHooks: {
      user: { create: { before: captureSignupContext, after: onUserCreated } },
    },
    emailAndPassword: {
      enabled: settings.email_auth_enabled !== 'false',
      requireEmailVerification: verifyEmails,
      // No session until the address is verified.
      autoSignIn: !verifyEmails,
      sendResetPassword: async ({ user, url }: { user: { email?: string | null }; url: string; token: string }) => {
        if (!user.email || coolingDown('reset', user.email)) return;
        try {
          await deliver(settings, {
            to: user.email,
            ...resetPasswordEmail({ appName: envConfigs.app_name, logoUrl: logoUrl(), url }),
          });
        } catch (e) {
          // Swallowed on purpose: surfacing it would reveal whether the account exists.
          console.error(`[auth] reset email failed for ${user.email}:`, e);
        }
      },
    },
    ...(verifyEmails
      ? {
          emailVerification: {
            // The UI sends verification mail itself (with a callback URL).
            sendOnSignUp: false,
            sendOnSignIn: false,
            autoSignInAfterVerification: true,
            expiresIn: 24 * 60 * 60,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            sendVerificationEmail: async ({ user, url }: { user: any; url: string; token: string }) => {
              if (coolingDown('verify', user?.email)) return;
              try {
                await deliver(settings, {
                  to: user.email,
                  ...verifyEmail({ appName: envConfigs.app_name, logoUrl: logoUrl(), url }),
                });
              } catch (e) {
                console.error(`[auth] verification email failed for ${user?.email}:`, e);
              }
            },
          },
        }
      : {}),
    socialProviders: await getSocialProviders(settings),
    plugins: [
      // Workspaces: organization / member / invitation tables and session.activeOrganizationId.
      organization({
        allowUserToCreateOrganization: true,
        organizationLimit: 5,
        membershipLimit: 50,
        invitationExpiresIn: 7 * 24 * 60 * 60,
        creatorRole: 'owner',
        cancelPendingInvitationsOnReInvite: true,
        // Invitations still require the signed-in email to match the invited one.
        requireEmailVerificationOnInvitation: false,
        organizationHooks: {
          // Return pooled credits to the deleting owner first; refuse while jobs are running.
          beforeDeleteOrganization: async ({ organization: org, user }) => {
            try {
              await returnWorkspaceCreditsToOwner({
                organizationId: org.id,
                owner: { id: user.id, email: user.email },
              });
            } catch (e) {
              if (e instanceof WorkspaceCreditsError && e.code === 'HELD_RESERVATIONS') {
                throw new APIError('BAD_REQUEST', { message: e.message, code: 'WORKSPACE_HAS_RUNNING_JOBS' });
              }
              throw e;
            }
          },
        },
        // Without an email provider the invite link still works; it is only logged.
        sendInvitationEmail: async ({ email, organization: org, inviter, id }) => {
          const url = `${envConfigs.app_url}/invite/${id}`;
          const from = inviter.user.name || inviter.user.email;
          try {
            await deliver(settings, {
              to: email,
              ...workspaceInvitationEmail({
                appName: envConfigs.app_name,
                logoUrl: logoUrl(),
                url,
                inviter: from,
                workspace: org.name,
              }),
            });
          } catch (e) {
            console.error(`[auth] invitation email failed for ${email} (workspace ${org.id}):`, e);
          }
        },
      }),
      ...(isSocialProviderConfigured(settings, 'google') && settings.google_one_tap_enabled === 'true'
        ? [oneTap()]
        : []),
    ],
  };
}

/** OAuth providers whose switch, client id and secret are all configured. */
export async function getSocialProviders(settings: Settings) {
  return buildSocialProviders(settings);
}

/** Maps the app's database provider name to better-auth's adapter provider. */
export function getDatabaseProvider(provider: string): 'sqlite' | 'pg' | 'mysql' {
  if (provider === 'postgresql') return 'pg';
  if (provider === 'mysql') return 'mysql';
  if (provider === 'sqlite' || provider === 'turso' || provider === 'd1') return 'sqlite';
  throw new Error(`Unsupported database provider for auth: ${provider}`);
}
