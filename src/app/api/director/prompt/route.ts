import { z } from 'zod';

import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  falLlmConfigured,
  transformDirectorPrompt,
} from '@/shared/lib/fal-llm';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import { getSignUser } from '@/shared/models/user';

const input = z.object({
  prompt: z.string().trim().min(1).max(20000),
  operation: z.enum(['polish', 'translate']),
  protectedTerms: z
    .array(z.string().trim().min(1).max(200))
    .max(50)
    .default([]),
  language: z
    .enum([
      'Chinese',
      'English',
      'Japanese',
      'Korean',
      'Spanish',
      'French',
      'German',
    ])
    .default('English'),
});
export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'Sign in required.');
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success)
      return errorJson('validation', 'Invalid prompt request.');
    if (!falLlmConfigured())
      return errorJson('provider_failed', 'Prompt assistance has been retired.');
    if (
      await enforceMinIntervalRateLimit(request, {
        intervalMs: 2000,
        keyPrefix: 'director-prompt',
        extraKey: user.id,
      })
    )
      return errorJson('rate_limited', 'Please wait before retrying.');
    const text = await transformDirectorPrompt(
      parsed.data.prompt,
      parsed.data.operation,
      parsed.data.language,
      parsed.data.protectedTerms
    );
    return itemJson({ text });
  } catch (error) {
    console.error('[director/prompt] transformation failed', error);
    return errorJson(
      'provider_failed',
      'Prompt assistance failed. Your original prompt is unchanged.'
    );
  }
}
