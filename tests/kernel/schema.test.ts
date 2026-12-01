import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  expectRejects,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

describe('kernel schema v1 (ADR 0002 S3)', () => {
  let db: KernelTestDb;
  let userId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
  });

  it('rejects an illegal owner_type (ck_job_owner_type)', async () => {
    await expectRejects(
      db.insert(schema.job).values(jobValues(userId, { ownerType: 'martian' })),
      /ck_job_owner_type|CHECK/i
    );
  });

  it('rejects an illegal job state (ck_job_state)', async () => {
    await expectRejects(
      db.insert(schema.job).values(jobValues(userId, { state: 'DANCING' })),
      /ck_job_state|CHECK/i
    );
  });

  it('rejects a job whose creator does not exist (FK enforced)', async () => {
    await expectRejects(
      db
        .insert(schema.job)
        .values(jobValues(userId, { createdByUserId: 'ghost-user' })),
      /FOREIGN KEY/i
    );
  });

  it('enforces UNIQUE(owner_type, owner_id, idempotency_key)', async () => {
    const key = testId('idem');
    await db
      .insert(schema.job)
      .values(jobValues(userId, { idempotencyKey: key }));
    await expectRejects(
      db.insert(schema.job).values(jobValues(userId, { idempotencyKey: key })),
      /UNIQUE/i
    );
  });

  it('dedupes webhook deliveries on (provider, provider_event_id)', async () => {
    const row = {
      id: testId('hook'),
      provider: 'openrouter',
      providerEventId: 'job-123-completed',
      payload: '{}',
    };
    await db.insert(schema.webhookInbox).values(row);
    // Duplicate delivery is dropped, not an error — the ingress uses
    // INSERT OR IGNORE so replays become no-ops (§9.2).
    await db
      .insert(schema.webhookInbox)
      .values({ ...row, id: testId('hook') })
      .onConflictDoNothing();
    const rows = await db.select().from(schema.webhookInbox);
    expect(rows).toHaveLength(1);
  });

  it('enforces UNIQUE(provider_route, provider_task_id) but allows many NULL task ids', async () => {
    const jv = jobValues(userId);
    await db.insert(schema.job).values(jv);
    const stepId = testId('step');
    await db
      .insert(schema.jobStep)
      .values({ id: stepId, jobId: jv.id, stepNo: 1 });

    const attempt = (
      overrides: Partial<typeof schema.jobAttempt.$inferInsert>
    ) =>
      db.insert(schema.jobAttempt).values({
        id: testId('att'),
        jobId: jv.id,
        stepId,
        attemptNo: 0,
        providerSlug: 'openrouter',
        providerRoute: 'google/gemini-3.1-flash-image',
        ...overrides,
      });

    // Two pre-response attempts (NULL task id) may coexist.
    await attempt({ attemptNo: 1 });
    await attempt({ attemptNo: 2 });
    // A concrete provider task id is recorded at most once per route (§9.5).
    await attempt({ attemptNo: 3, providerTaskId: 'task-abc' });
    await expectRejects(
      attempt({ attemptNo: 4, providerTaskId: 'task-abc' }),
      /UNIQUE/i
    );
  });
});
