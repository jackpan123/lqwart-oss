import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
const schema = await import('@/config/db/schema.postgres');
const { createDirectorStory } = await import('@/shared/models/director');
const {
  ensureDirectorAgentSession,
  createDirectorAgentConversation,
  listDirectorAgentSessions,
  manageDirectorAgentConversation,
  appendDirectorAgentEvents,
  listDirectorAgentEvents,
  claimDirectorAgentTurn,
  releaseDirectorAgentTurn,
} = await import('@/shared/models/director-agent');
let userId: string;
let other: string;
let storyId: string;
beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  other = await seedUser(testDb);
  storyId = (await createDirectorStory(userId, {
    brief: 'Conversation isolation',
  }))!.story.id;
});
describe('Director project conversations', () => {
  it('keeps primary identity, idempotent creation, independent events and owner scoping', async () => {
    const primary = (await ensureDirectorAgentSession(userId, storyId))!;
    const id = testId('das');
    const second = (await createDirectorAgentConversation(
      userId,
      storyId,
      id,
      'New Agent'
    ))!;
    expect(second.isPrimary).toBe(false);
    expect(second.autoMode?.enabled).toBe(false);
    expect(
      (await createDirectorAgentConversation(userId, storyId, id, 'retry'))!.id
    ).toBe(id);
    expect((await ensureDirectorAgentSession(userId, storyId))!.id).toBe(
      primary.id
    );
    await appendDirectorAgentEvents(userId, primary.id, [
      { kind: 'user_message', payload: { text: 'primary' } },
    ]);
    await appendDirectorAgentEvents(userId, id, [
      { kind: 'user_message', payload: { text: 'secondary' } },
    ]);
    expect(
      (await listDirectorAgentEvents(userId, id)).map((e) => e.payload)
    ).toEqual([{ text: 'secondary' }]);
    expect((await listDirectorAgentSessions(userId, storyId))?.length).toBe(2);
    expect(await listDirectorAgentSessions(other, storyId)).toBeNull();
    expect(
      await manageDirectorAgentConversation(other, storyId, id, {
        title: 'intrusion',
      })
    ).toBeNull();
    const another = (await createDirectorStory(userId, {
      brief: 'other story',
    }))!.story.id;
    expect(
      await manageDirectorAgentConversation(userId, another, id, {
        archive: true,
      })
    ).toBeNull();
  });
  it('serializes claims across conversations, refuses busy deletion, archives without deleting events', async () => {
    const primary = (await ensureDirectorAgentSession(userId, storyId))!;
    const second = (await createDirectorAgentConversation(
      userId,
      storyId,
      testId('das'),
      'New Agent'
    ))!;
    expect(await claimDirectorAgentTurn(userId, second.id)).toBe(true);
    expect(await claimDirectorAgentTurn(userId, primary.id)).toBe(false);
    expect(
      await manageDirectorAgentConversation(userId, storyId, second.id, {
        archive: true,
      })
    ).toBeNull();
    await appendDirectorAgentEvents(userId, second.id, [
      { kind: 'user_message', payload: { text: 'preserve' } },
    ]);
    await releaseDirectorAgentTurn(userId, second.id);
    expect(
      (await manageDirectorAgentConversation(userId, storyId, second.id, {
        title: 'renamed',
      }))!.title
    ).toBe('renamed');
    expect(
      (await manageDirectorAgentConversation(userId, storyId, second.id, {
        archive: true,
      }))!.status
    ).toBe('ended');
    expect(await claimDirectorAgentTurn(userId, second.id)).toBe(false);
    expect(await claimDirectorAgentTurn(userId, primary.id)).toBe(true);
    expect(
      await manageDirectorAgentConversation(userId, storyId, primary.id, {
        archive: true,
      })
    ).toBeNull();
    expect(await listDirectorAgentSessions(userId, storyId)).toHaveLength(1);
    expect(
      await testDb
        .select()
        .from(schema.directorAgentEvent)
        .where(eq(schema.directorAgentEvent.sessionId, second.id))
    ).toHaveLength(1);
  });
});

it('keeps the editing conversation idempotent, owner scoped, and separate from the primary', async () => {
  const { directorEditorSessionId } = await import(
    '@/shared/contracts/director-editor-session'
  );
  const primary = (await ensureDirectorAgentSession(userId, storyId))!;
  const id = directorEditorSessionId(storyId);
  const [first, retry] = await Promise.all([
    createDirectorAgentConversation(userId, storyId, id, 'LQW Editor'),
    createDirectorAgentConversation(userId, storyId, id, 'LQW Editor'),
  ]);
  expect(first?.id).toBe(id);
  expect(retry?.id).toBe(id);
  expect(first?.autoMode?.enabled).toBe(false);
  expect(first?.lastSeq).toBe(0);
  expect((await ensureDirectorAgentSession(userId, storyId))?.id).toBe(
    primary.id
  );
  expect(
    await createDirectorAgentConversation(other, storyId, id, 'intrusion')
  ).toBeNull();
  expect(
    await manageDirectorAgentConversation(userId, storyId, id, {
      archive: true,
    })
  ).toBeNull();
  expect(await listDirectorAgentEvents(userId, id)).toHaveLength(0);
});

it('keeps the editor available when project conversations reach their limit', async () => {
  await ensureDirectorAgentSession(userId, storyId);
  for (let i = 0; i < 19; i++)
    await createDirectorAgentConversation(
      userId,
      storyId,
      testId('das'),
      `Conversation ${i}`
    );
  expect(
    await createDirectorAgentConversation(
      userId,
      storyId,
      testId('das'),
      'Over limit'
    )
  ).toBeNull();
  const { directorEditorSessionId } = await import(
    '@/shared/contracts/director-editor-session'
  );
  const editor = await createDirectorAgentConversation(
    userId,
    storyId,
    directorEditorSessionId(storyId),
    'LQW Editor'
  );
  expect(editor?.lastSeq).toBe(0);
  expect(
    await createDirectorAgentConversation(
      userId,
      storyId,
      testId('das'),
      'Still over limit'
    )
  ).toBeNull();
});
