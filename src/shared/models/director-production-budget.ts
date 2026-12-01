import 'server-only';

import { sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { credit, creditReservation, job } from '@/config/db/schema';
import type { DirectorProductionSettings } from '@/shared/contracts/director-production';

/** Holds count immediately, captures count once, refunded media does not count.
 * Grants and spending on another episode cannot reset this episode's allowance. */
export async function remainingDirectorProductionCredits(
  userId: string,
  storyId: string,
  settings: DirectorProductionSettings | null
): Promise<number | null> {
  if (settings?.creditLimit == null || !settings.budgetStartedAt) return null;
  const result = await db().execute(sql`
    select (
      coalesce((select sum(r.credits) from ${creditReservation} r
        join ${job} j on j.id = r.job_id
        where r.owner_type = 'user' and r.owner_id = ${userId}
          and r.state in ('HELD', 'CAPTURED')
          and j.created_at >= ${settings.budgetStartedAt}::timestamptz
          and j.input::jsonb->'toolParams'->>'directorStoryId' = ${storyId}), 0)
      + coalesce((select sum(-c.credits) from ${credit} c
        where c.owner_type = 'user' and c.owner_id = ${userId}
          and c.transaction_type = 'consume' and c.transaction_scene = 'director_agent'
          and c.created_at >= ${settings.budgetStartedAt}::timestamptz
          and c.metadata::jsonb->>'storyId' = ${storyId}), 0)
    ) as spent
  `);
  const rows = Array.isArray(result)
    ? result
    : (result as { rows?: unknown[] }).rows;
  const spent = Number((rows?.[0] as { spent?: unknown } | undefined)?.spent);
  if (!Number.isFinite(spent) || spent < 0)
    throw new Error('Cannot verify episode spending; production is paused.');
  return Math.max(0, settings.creditLimit - spent);
}
