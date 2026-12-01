import { z } from 'zod';

import { respData, respErr } from '@/shared/lib/resp';
import { createFeedback, FEEDBACK_RATINGS } from '@/shared/models/feedback';
import { getUserInfo } from '@/shared/models/user';

const Body = z.object({
  content: z.string().trim().min(1).max(5000),
  rating: z.enum(FEEDBACK_RATINGS).optional(),
  page: z.string().max(300).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await getUserInfo();
    if (!user) {
      return respErr('no auth, please sign in');
    }

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return respErr('invalid params');
    }

    await createFeedback({ userId: user.id, ...parsed.data });
    return respData({ ok: true });
  } catch (e) {
    console.log('submit feedback failed:', e);
    return respErr('submit feedback failed');
  }
}
