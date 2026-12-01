import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
const schema = await import('@/config/db/schema.postgres');
const { getAdminGenerationTasks, getAdminGenerationSummary } = await import(
  '@/shared/models/admin-generation-tasks'
);

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
});

async function seed() {
  const a = await seedUser(testDb, 'external-a');
  const b = await seedUser(testDb, 'owner-b');
  await testDb
    .update(schema.user)
    .set({ utmSource: 'pinterest_image01' })
    .where(eq(schema.user.id, a));
  await testDb.insert(schema.job).values([
    jobValues(a, {
      id: 'success',
      ownerType: 'organization',
      ownerId: 'workspace-id',
      state: 'SUCCEEDED',
      createdAt: new Date('2026-10-12T02:00:00Z'),
      terminalAt: new Date('2026-10-12T02:01:00Z'),
      input: '{"prompt":"coffee cup"}',
      creditsCharged: 18,
    }),
    jobValues(a, {
      id: 'failed',
      state: 'FAILED',
      createdAt: new Date('2026-10-13T02:00:00Z'),
      terminalAt: new Date('2026-10-13T02:01:00Z'),
      input: 'invalid json',
    }),
    jobValues(b, {
      id: 'internal',
      state: 'SUCCEEDED',
      mediaType: 'video',
      capability: 'video.t2v',
      createdAt: new Date('2026-10-14T02:00:00Z'),
      terminalAt: new Date('2026-10-14T02:01:00Z'),
    }),
    jobValues(a, {
      id: 'pending',
      state: 'ACCEPTED',
      createdAt: new Date('2026-10-15T02:00:00Z'),
    }),
  ]);
  return { a, b };
}

describe('current admin generation records', () => {
  it('joins the submitting user even for workspace jobs and keeps reserved credits distinct', async () => {
    const { a } = await seed();
    const rows = await getAdminGenerationTasks({ userId: a });
    expect(rows.map((r) => r.id)).toEqual(['pending', 'failed', 'success']);
    const success = rows.find((r) => r.id === 'success')!;
    expect(success.user?.id).toBe(a);
    expect(success.utmSource).toBe('pinterest_image01');
    expect(success.reservedCredits).toBe(18);
    expect(success.prompt).toBe('coffee cup');
    expect(rows.find((r) => r.id === 'failed')?.prompt).toBe('');
  });

  it('uses identical user/status/media/time predicates for rows and summaries', async () => {
    const { a } = await seed();
    const filters = {
      userId: a,
      mediaType: 'image',
      from: new Date('2026-10-12T02:00:00Z'),
      to: new Date('2026-10-15T02:00:00Z'),
    };
    expect((await getAdminGenerationTasks(filters)).map((r) => r.id)).toEqual([
      'failed',
      'success',
    ]);
    const summary = await getAdminGenerationSummary(filters);
    expect(summary.total).toBe(2);
    expect(summary.succeeded).toBe(1);
    expect(summary.firstSucceededAt?.toISOString()).toBe(
      '2026-10-12T02:01:00.000Z'
    );
    expect(
      (await getAdminGenerationSummary({ ...filters, state: 'FAILED' }))
        .succeeded
    ).toBe(0);
  });

  it('paginates deterministically and does not mistake pending or empty users for successes', async () => {
    const { a } = await seed();
    expect(
      (await getAdminGenerationTasks({ userId: a, page: 2, limit: 1 })).map(
        (r) => r.id
      )
    ).toEqual(['failed']);
    expect(
      await getAdminGenerationSummary({ userId: a, state: 'ACCEPTED' })
    ).toEqual({ total: 1, succeeded: 0, firstSucceededAt: null });
    expect(await getAdminGenerationSummary({ userId: 'no-jobs' })).toEqual({
      total: 0,
      succeeded: 0,
      firstSucceededAt: null,
    });
  });
  it('groups music capabilities under Music without hiding them from Audio', async () => {
    const { a } = await seed();
    await testDb
      .insert(schema.job)
      .values([
        jobValues(a, { mediaType: 'audio', capability: 'audio.music' }),
        jobValues(a, { mediaType: 'audio', capability: 'audio.music_long' }),
        jobValues(a, { mediaType: 'audio', capability: 'audio.tts' }),
      ]);
    const music = { userId: a, mediaType: 'music' };
    expect(await getAdminGenerationSummary(music)).toMatchObject({
      total: 2,
      succeeded: 0,
    });
    expect(await getAdminGenerationTasks(music)).toHaveLength(2);
    expect(
      await getAdminGenerationTasks({ userId: a, mediaType: 'audio' })
    ).toHaveLength(3);
  });
});
