import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { organization } from 'better-auth/plugins';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';
import { getUuid } from '@/shared/lib/hash';

import { createKernelTestDb, type KernelTestDb } from '../../kernel/helpers';

/**
 * 团队工作区第一期(2026-09-14,spec docs/superpowers/specs/2026-09-14-team-workspaces-design.md):
 * better-auth organization 插件跑在**真迁移链**(0095 建的 organization / member /
 * invitation 三表 + session.active_organization_id)上 —— 建组织、切当前工作区、
 * 邀请、第二个用户接受、成员表两边一致、移除。表结构与插件字段对不上时这里
 * 第一时间红,而不是等线上 500。
 */
function makeAuth(db: KernelTestDb) {
  return betterAuth({
    baseURL: 'http://localhost:3000',
    secret: 'pg-org-test-secret-0123456789abcdef0123456789abcdef',
    emailAndPassword: { enabled: true },
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    user: {
      additionalFields: {
        utmSource: { type: 'string', input: false, required: false, defaultValue: '' },
        ip: { type: 'string', input: false, required: false, defaultValue: '' },
        locale: { type: 'string', input: false, required: false, defaultValue: '' },
      },
    },
    advanced: { database: { generateId: () => getUuid() } },
    plugins: [
      organization({
        allowUserToCreateOrganization: true,
        creatorRole: 'owner',
        invitationExpiresIn: 60 * 60 * 24 * 7,
        requireEmailVerificationOnInvitation: false,
      }),
    ],
    logger: { disabled: true },
  });
}

async function signUpAndCookie(
  auth: ReturnType<typeof makeAuth>,
  email: string
) {
  const password = 'Org-test-pass-1234';
  await auth.api.signUpEmail({ body: { name: email.split('@')[0], email, password } });
  const response = await auth.api.signInEmail({
    body: { email, password },
    asResponse: true,
  });
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0];
  return new Headers({ cookie });
}

describe('better-auth organization plugin on the real postgres migration chain', () => {
  let db: KernelTestDb;
  let auth: ReturnType<typeof makeAuth>;
  let ownerHeaders: Headers;
  let memberHeaders: Headers;
  let orgId = '';
  let invitationId = '';

  beforeAll(async () => {
    ({ db } = await createKernelTestDb());
    auth = makeAuth(db);
    ownerHeaders = await signUpAndCookie(auth, 'owner@example.com');
    memberHeaders = await signUpAndCookie(auth, 'teammate@example.com');
  });

  it('createOrganization → organization 行 + 创建者 owner 成员行', async () => {
    const org = await auth.api.createOrganization({
      body: { name: 'Probe Team', slug: 'probe-team-abc123' },
      headers: ownerHeaders,
    });
    expect(org?.id).toBeTruthy();
    orgId = org!.id;

    const rows = await db
      .select()
      .from(schema.organization)
      .where(eq(schema.organization.id, orgId));
    expect(rows).toHaveLength(1);
    expect(rows[0].slug).toBe('probe-team-abc123');

    const members = await db
      .select()
      .from(schema.member)
      .where(eq(schema.member.organizationId, orgId));
    expect(members).toHaveLength(1);
    expect(members[0].role).toBe('owner');
  });

  it('setActiveOrganization 写进 session.active_organization_id', async () => {
    await auth.api.setActiveOrganization({
      body: { organizationId: orgId },
      headers: ownerHeaders,
    });
    const session = await auth.api.getSession({ headers: ownerHeaders });
    expect(session?.session.activeOrganizationId).toBe(orgId);

    // 注册(autoSignIn)+ 登录给同一用户建了两条 session,必须按当前 cookie 的 token 取行
    const [row] = await db
      .select()
      .from(schema.session)
      .where(eq(schema.session.token, session!.session.token));
    expect(row.activeOrganizationId).toBe(orgId);
  });

  it('createInvitation → invitation 行(pending,7 天后过期)', async () => {
    const inv = await auth.api.createInvitation({
      body: { email: 'teammate@example.com', role: 'member', organizationId: orgId },
      headers: ownerHeaders,
    });
    expect(inv.status).toBe('pending');
    invitationId = inv.id;

    const [row] = await db
      .select()
      .from(schema.invitation)
      .where(eq(schema.invitation.id, invitationId));
    expect(row.email).toBe('teammate@example.com');
    expect(row.expiresAt).toBeInstanceOf(Date);
    expect(row.expiresAt!.getTime() - Date.now()).toBeGreaterThan(6 * 24 * 3600_000);
  });

  it('被邀请人 acceptInvitation → 成为 member,两边看到的成员表一致', async () => {
    const accepted = await auth.api.acceptInvitation({
      body: { invitationId },
      headers: memberHeaders,
    });
    expect(accepted?.member.role).toBe('member');

    const full = await auth.api.getFullOrganization({
      query: { organizationId: orgId },
      headers: ownerHeaders,
    });
    expect(full?.members.map((m) => m.user.email).sort()).toEqual([
      'owner@example.com',
      'teammate@example.com',
    ]);
    expect(full?.invitations.filter((i) => i.status === 'pending')).toHaveLength(0);

    const mine = await auth.api.listOrganizations({ headers: memberHeaders });
    expect(mine.map((o) => o.id)).toContain(orgId);
  });

  it('member 不能移除别人;owner 能移除 member', async () => {
    const full = await auth.api.getFullOrganization({
      query: { organizationId: orgId },
      headers: ownerHeaders,
    });
    const ownerMember = full!.members.find((m) => m.role === 'owner')!;
    const teammate = full!.members.find((m) => m.role === 'member')!;

    await expect(
      auth.api.removeMember({
        body: { memberIdOrEmail: ownerMember.id, organizationId: orgId },
        headers: memberHeaders,
      })
    ).rejects.toBeTruthy();

    await auth.api.removeMember({
      body: { memberIdOrEmail: teammate.id, organizationId: orgId },
      headers: ownerHeaders,
    });
    const members = await db
      .select()
      .from(schema.member)
      .where(eq(schema.member.organizationId, orgId));
    expect(members).toHaveLength(1);
  });
});
