import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
const schema = await import('@/config/db/schema.postgres');
const { DirectorProductionSettings, DirectorProductionInput } = await import(
  '@/shared/contracts/director-production'
);
const { remainingDirectorProductionCredits } = await import(
  '@/shared/models/director-production-budget'
);
const { grantCreditsForUser } = await import('@/shared/models/credit');
const { chargeDirectorAgentTurn } = await import(
  '@/shared/models/director-agent-billing'
);
const { createDirectorStory, getDirectorStory } = await import(
  '@/shared/models/director'
);
const {
  ensureDirectorAgentSession,
  updateDirectorAgentSession,
  claimDirectorAgentTurn,
} = await import('@/shared/models/director-agent');
let userId: string;
const input = () =>
  DirectorProductionInput.parse({
    videoModelSlug: 'seedance-1.5-pro',
    creditLimit: 3000,
  });

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  await grantCreditsForUser({
    user: { id: userId, email: `${userId}@example.com` } as never,
    credits: 10000,
    description: 'test',
  });
});

describe('episode production allowance', () => {
  it('counts held/captured media once and actual agent charges; ignores grants, refunds, prior work and other episodes', async () => {
    const settings = DirectorProductionSettings.parse({
      ...input(),
      budgetStartedAt: new Date(Date.now() - 1000).toISOString(),
    });
    for (const [state, credits, storyId, old] of [
      ['HELD', 180, 'ep1', false],
      ['CAPTURED', 360, 'ep1', false],
      ['RELEASED', 100, 'ep1', false],
      ['REVERSED', 100, 'ep1', false],
      ['HELD', 200, 'ep2', false],
      ['CAPTURED', 400, 'ep1', true],
    ] as const) {
      const values = jobValues(userId, {
        input: JSON.stringify({ toolParams: { directorStoryId: storyId } }),
        ...(old ? { createdAt: new Date('2020-01-01') } : {}),
      });
      await testDb.insert(schema.job).values(values);
      await testDb.insert(schema.creditReservation).values({
        id: testId('r'),
        ownerType: 'user',
        ownerId: userId,
        jobId: values.id!,
        credits,
        state,
      });
    }
    expect(
      await remainingDirectorProductionCredits(userId, 'ep1', settings)
    ).toBe(2460);
    await chargeDirectorAgentTurn({
      userId,
      sessionId: 's1',
      storyId: 'ep1',
      usage: { inputTokens: 8000, outputTokens: 500 },
      agentModel: 'anthropic/claude-sonnet-5.5',
    });
    expect(
      await remainingDirectorProductionCredits(userId, 'ep1', settings)
    ).toBe(2430);
    await grantCreditsForUser({
      user: { id: userId, email: `${userId}@example.com` } as never,
      credits: 1000,
      description: 'recharge',
    });
    expect(
      await remainingDirectorProductionCredits(userId, 'ep1', settings)
    ).toBe(2430);
    expect(
      await remainingDirectorProductionCredits(userId, 'ep1', null)
    ).toBeNull();
  });

  it('clamps the actual chat debit to remaining allowance and reports the amount really charged', async () => {
    expect(
      await chargeDirectorAgentTurn({
        userId,
        sessionId: 's1',
        storyId: 'ep1',
        usage: { inputTokens: 8000, outputTokens: 500 },
        agentModel: 'anthropic/claude-sonnet-5.5',
        maxCredits: 12,
      })
    ).toEqual({ credits: 12, charged: false });
    expect(
      await chargeDirectorAgentTurn({
        userId,
        sessionId: 's1',
        storyId: 'ep1',
        usage: null,
        agentModel: 'anthropic/claude-sonnet-5.5',
        maxCredits: 0,
      })
    ).toEqual({ credits: 0, charged: false });
    const rows = await testDb.select().from(schema.credit);
    expect(
      rows
        .filter((row) => row.transactionType === 'consume')
        .map((row) => row.credits)
    ).toEqual([-12]);
  });

  it('saves execution preferences outside story content, retains the spending anchor, and refuses changes during a live turn', async () => {
    const created = (await createDirectorStory(userId, {
      brief: '明天的自己打来电话。',
    }))!;
    const session = (await ensureDirectorAgentSession(
      userId,
      created.story.id
    ))!;
    const saved = (await updateDirectorAgentSession(userId, session.id, {
      productionSettings: input(),
    }))!;
    expect(saved.productionSettings?.budgetStartedAt).toBeTypeOf('string');
    const next = (await updateDirectorAgentSession(userId, session.id, {
      productionSettings: { ...input(), resolution: '720p' },
    }))!;
    expect(next.productionSettings?.budgetStartedAt).toBe(
      saved.productionSettings?.budgetStartedAt
    );
    expect((await getDirectorStory(userId, created.story.id))!.brief).toBe(
      '明天的自己打来电话。'
    );
    expect(await claimDirectorAgentTurn(userId, session.id)).toBe(true);
    expect(
      await updateDirectorAgentSession(userId, session.id, {
        productionSettings: { ...input(), creditLimit: 5000 },
      })
    ).toBeNull();
    const other = await seedUser(testDb);
    expect(
      await updateDirectorAgentSession(other, session.id, {
        productionSettings: input(),
      })
    ).toBeNull();
  });
});
