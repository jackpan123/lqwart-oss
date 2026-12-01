/**
 * S11 harness units (ADR 0002 §5): stub adapters, kernel kill switches,
 * probe bookkeeping, and the report math the prod verdicts rely on. The
 * scenarios themselves run against prod D1 — these tests pin the tools.
 */
import { acceptJob } from '@/platform/kernel/accept';
import { getFlag, setFlag } from '@/platform/kernel/flags';
import { ProviderError } from '@/platform/kernel/provider';
import {
  insertProbes,
  jobsCensus,
  probeReport,
  recordProbeFire,
} from '@/platform/kernel/validation';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import {
  parseDirectives,
  parseStubTaskId,
  pixelBytes,
  stubImages,
  stubVideos,
} from '@/extensions/ai/stub';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

describe('stub adapters (S11)', () => {
  it('returns real PNG bytes instantly for undirected prompts', async () => {
    const result = await stubImages.generate(
      { providerModelId: 'stub/pixel', prompt: 'anything at all', n: 2 },
      { apiKey: 'stub-key' }
    );
    expect(result.images).toHaveLength(2);
    expect(result.images[0].contentType).toBe('image/png');
    // PNG magic bytes — the suite persists REAL media, not placeholders.
    expect(Array.from(result.images[0].bytes.slice(0, 4))).toEqual([
      0x89, 0x50, 0x4e, 0x47,
    ]);
    expect(result.costUsd).toBe(0);
  });

  it('honors delay/fail directives', async () => {
    const started = Date.now();
    await stubImages.generate(
      { providerModelId: 'stub/pixel', prompt: 'delay:120 slow pixel' },
      { apiKey: 'stub-key' }
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(110);

    await expect(
      stubImages.generate(
        { providerModelId: 'stub/pixel', prompt: 'fail:refused nope' },
        { apiKey: 'stub-key' }
      )
    ).rejects.toMatchObject({ kind: 'refused' });
  });

  it('fail-until throws transient before the deadline and succeeds after', async () => {
    const until = Date.now() + 80;
    const prompt = `fail-until:${until} flaky pixel`;
    await expect(
      stubImages.generate(
        { providerModelId: 'stub/pixel', prompt },
        { apiKey: 'stub-key' }
      )
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof ProviderError && error.kind === 'transient'
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    const result = await stubImages.generate(
      { providerModelId: 'stub/pixel', prompt },
      { apiKey: 'stub-key' }
    );
    expect(result.images).toHaveLength(1);
  });

  it('video lifecycle is derivable from the task id alone (stateless)', async () => {
    const created = await stubVideos.create(
      { providerModelId: 'stub/clip', prompt: 'delay:60000 a clip' },
      { apiKey: 'stub-key' }
    );
    const parsed = parseStubTaskId(created.providerTaskId);
    expect(parsed?.delayMs).toBe(60_000);
    expect(parsed?.outcome).toBe('completed');
    // Still inside the delay window: in_progress, no content.
    const pending = await stubVideos.get(created.providerTaskId, {
      apiKey: 'stub-key',
    });
    expect(pending.status).toBe('in_progress');

    // A task whose window already elapsed reports completed — even to an
    // isolate that never saw create() (the CF-R5 reconciler property).
    const doneId = `stub::${Date.now() - 5000}::1000::completed`;
    const done = await stubVideos.get(doneId, { apiKey: 'stub-key' });
    expect(done.status).toBe('completed');
    const content = await stubVideos.downloadContent(done, {
      apiKey: 'stub-key',
    });
    expect(content.headers.get('content-type')).toBe('video/mp4');
    expect(new Uint8Array(await content.arrayBuffer())).toEqual(pixelBytes());

    const failedId = `stub::${Date.now() - 5000}::1000::failed`;
    const failed = await stubVideos.get(failedId, { apiKey: 'stub-key' });
    expect(failed.status).toBe('failed');
    expect(failed.errorMessage).toBeTruthy();
  });

  it('parses directives defensively', () => {
    expect(parseDirectives('no directives here')).toEqual({
      delayMs: 0,
      failKind: null,
      failUntilMs: null,
      outcome: 'completed',
    });
    expect(parseDirectives('delay:250 outcome:failed')).toMatchObject({
      delayMs: 250,
      outcome: 'failed',
    });
    expect(parseDirectives('fail:bogus')).toMatchObject({ failKind: null });
  });
});

describe('kernel kill switches (S11)', () => {
  let db: KernelTestDb;
  let userId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
  });

  it('defaults to on; set/flip round-trips through the config table', async () => {
    expect(await getFlag(db, 'kernel.accept_new_jobs')).toBe('on');
    await setFlag(db, 'kernel.accept_new_jobs', 'off');
    expect(await getFlag(db, 'kernel.accept_new_jobs')).toBe('off');
    await setFlag(db, 'kernel.accept_new_jobs', 'on');
    expect(await getFlag(db, 'kernel.accept_new_jobs')).toBe('on');
  });

  it('accept_new_jobs=off refuses before ANY write', async () => {
    await setFlag(db, 'kernel.accept_new_jobs', 'off');
    const result = await acceptJob(db, {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      capability: 'image.t2i',
      canonicalModelId: 'stub-pixel',
      input: { prompt: 'blocked' },
    });
    expect(result.outcome).toBe('accepts_disabled');
    expect(await db.select().from(schema.job)).toHaveLength(0);
    expect(await db.select().from(schema.creditReservation)).toHaveLength(0);
    expect(await db.select().from(schema.jobAttempt)).toHaveLength(0);
  });

  it('stub-pixel is accepted end-to-end once the switch is back on', async () => {
    await db.insert(schema.credit).values({
      id: testId('grant'),
      userId,
      ownerType: 'user' as const,
      ownerId: userId,
      transactionNo: testId('txn'),
      transactionType: 'grant',
      status: 'active',
      credits: 89,
      remainingCredits: 89,
    });
    const result = await acceptJob(db, {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      capability: 'image.t2i',
      canonicalModelId: 'stub-pixel',
      input: { prompt: 'delay:1000 pixel' },
    });
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    // Migration 0008 pinned 1 credit; 0052 面额换算后是 18(stub 路由不变)。
    expect(result.job.creditsCharged).toBe(18);
    expect(result.job.providerRoute).toBe('stub:pixel');
    expect(result.job.mediaType).toBe('image');
  });
});

describe('probe bookkeeping + reports (S11)', () => {
  let db: KernelTestDb;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
  });

  it('fired_at latches once while deliveries counts every delivery', async () => {
    const id = testId('probe');
    const target = Date.now() + 500;
    await insertProbes(db, [
      { id, mechanism: 'queue', targetFireAt: target },
    ]);

    const firstAt = target + 40;
    expect(await recordProbeFire(db, id, firstAt)).toBe(true);
    expect(await recordProbeFire(db, id, firstAt + 999)).toBe(false);

    const [row] = await db.select().from(schema.validationProbe);
    expect(Number(row.firedAt)).toBe(firstAt);
    expect(row.deliveries).toBe(2);
  });

  it('probeReport computes deviation percentiles, early + duplicate counts', async () => {
    const base = Date.now();
    const specs = Array.from({ length: 10 }, (_, i) => ({
      id: testId(`p${i}`),
      mechanism: 'alarm',
      targetFireAt: base + 1000,
    }));
    await insertProbes(db, specs);
    // Deviations 0..900ms; probe 0 fires 300ms EARLY; probe 9 never fires.
    for (let i = 0; i < 9; i++) {
      const deviation = i === 0 ? -300 : i * 100;
      await recordProbeFire(db, specs[i].id, base + 1000 + deviation);
    }
    await recordProbeFire(db, specs[1].id, base + 5000); // duplicate delivery

    const report = await probeReport(db, 'alarm', base - 1000);
    expect(report.count).toBe(10);
    expect(report.fired).toBe(9);
    expect(report.unfired).toBe(1);
    expect(report.earlyCount).toBe(1);
    expect(report.duplicateDeliveries).toBe(1);
    expect(report.maxAbsDeviationMs).toBe(800);
    expect(report.p95AbsDeviationMs).toBe(800);
    expect(report.minDeviationMs).toBe(-300);
  });

  it('jobsCensus counts states, latency percentiles and the ledger', async () => {
    const userId = await seedUser(db);
    await db.insert(schema.credit).values({
      id: testId('grant'),
      userId,
      ownerType: 'user' as const,
      ownerId: userId,
      transactionNo: testId('txn'),
      transactionType: 'grant',
      status: 'active',
      credits: 177,
      remainingCredits: 177,
    });
    const fromMs = Date.now() - 1000;
    const result = await acceptJob(db, {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      capability: 'image.t2i',
      canonicalModelId: 'stub-pixel',
      input: { prompt: 'census pixel' },
    });
    expect(result.outcome).toBe('accepted');

    const census = await jobsCensus(db, fromMs, Date.now() + 1000);
    expect(census.total).toBe(1);
    expect(census.byState.ACCEPTED).toBe(1);
    expect(census.ledger.reservations.HELD).toBe(1);
    expect(census.ledger.reserveEntries).toBe(1);
    expect(census.ledger.captureEntries).toBe(0);
    expect(census.ledger.heldUnderTerminal).toBe(0);
    expect(census.e2e.succeeded).toBe(0);
    expect(census.e2e.p95Ms).toBeNull();
  });
});
