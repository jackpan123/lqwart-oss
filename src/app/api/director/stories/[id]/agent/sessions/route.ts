import { z } from 'zod';

import { directorEditorSessionId } from '@/shared/contracts/director-editor-session';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  createDirectorAgentConversation,
  listDirectorAgentSessions,
  manageDirectorAgentConversation,
} from '@/shared/models/director-agent';
import { getSignUser } from '@/shared/models/user';

const Input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('editor') }),
  z.object({
    action: z.literal('create'),
    id: z.string().regex(/^das_[0-9a-f-]{36}$/i),
    title: z.string().trim().min(1).max(80),
  }),
  z.object({
    action: z.literal('rename'),
    id: z.string().min(1).max(100),
    title: z.string().trim().min(1).max(80),
  }),
  z.object({ action: z.literal('archive'), id: z.string().min(1).max(100) }),
]);
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const sessions = await listDirectorAgentSessions(user.id, id);
    return sessions
      ? itemJson(sessions)
      : errorJson('validation', 'story not found');
  } catch (error) {
    console.error('[director/conversations] list failed', error);
    return errorJson('internal', 'could not load conversations');
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const parsed = Input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return errorJson('validation', 'invalid conversation');
    const { id: storyId } = await params;
    const input = parsed.data;
    const session =
      input.action === 'editor'
        ? await createDirectorAgentConversation(
            user.id,
            storyId,
            directorEditorSessionId(storyId),
            'LQW Editor'
          )
        : input.action === 'create'
          ? await createDirectorAgentConversation(
              user.id,
              storyId,
              input.id,
              input.title
            )
          : await manageDirectorAgentConversation(
              user.id,
              storyId,
              input.id,
              input.action === 'rename'
                ? { title: input.title }
                : { archive: true }
            );
    return session
      ? itemJson(session)
      : errorJson(
          'conflict',
          'conversation unavailable, busy, or limit reached'
        );
  } catch (error) {
    console.error('[director/conversations] change failed', error);
    return errorJson('internal', 'could not change conversation');
  }
}
