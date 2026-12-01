import { z } from 'zod';

import { respData, respErr } from '@/shared/lib/resp';
import {
  mark,
  record,
  runWithTiming,
  withServerTiming,
} from '@/shared/lib/server-timing';
import { getCreditLedger } from '@/shared/models/credit';
import { getActiveOwner, getUserInfo } from '@/shared/models/user';

const PAGE_SIZE = 20;

const Body = z.object({
  type: z.enum(['all', 'spent', 'granted', 'refunded']).default('all'),
  cursor: z.string().datetime().optional(),
});

// Credits History modal feed:
// infinite scroll, PAGE_SIZE rows per call, createdAt cursor.
export async function POST(req: Request) {
  const start = performance.now();
  return runWithTiming(async () => {
    try {
      return withServerTiming(await handle(req, start));
    } catch (e) {
      console.log('get credit ledger failed:', e);
      record('total', performance.now() - start);
      return withServerTiming(respErr('get credit ledger failed'));
    }
  });
}

async function handle(req: Request, start: number) {
  {
    const user = await getUserInfo();
    if (!user) {
      record('total', performance.now() - start);
      return respErr('no auth, please sign in');
    }

    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return respErr('invalid params');
    }
    const { type, cursor } = parsed.data;

    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };
    const items = await mark('ledger', () =>
      getCreditLedger({
        owner,
        kind: type === 'all' ? undefined : type,
        before: cursor ? new Date(cursor) : undefined,
        limit: PAGE_SIZE,
      })
    );

    record('total', performance.now() - start);
    return respData({
      items: items.map((item) => ({
        ...item,
        createdAt: item.createdAt.toISOString(),
      })),
      nextCursor:
        items.length === PAGE_SIZE
          ? items[items.length - 1].createdAt.toISOString()
          : null,
    });
  }
}
