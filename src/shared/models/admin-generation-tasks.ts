import 'server-only';

import { and, count, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { job, user } from '@/config/db/schema';

export interface AdminGenerationFilters {
  userId?: string;
  mediaType?: string;
  state?: string;
  from?: Date;
  to?: Date;
}

interface AdminGenerationRow {
  id: string;
  createdAt: Date;
  terminalAt: Date | null;
  state: string;
  reservedCredits: number;
  mediaType: string;
  capability: string;
  providerRoute: string | null;
  model: string;
  input: string;
  errorCode: string | null;
  utmSource: string | null;
  user: {
    id: string;
    name: string;
    email: string;
    image: string | null;
  } | null;
}

function conditions(filters: AdminGenerationFilters) {
  return and(
    filters.userId ? eq(job.createdByUserId, filters.userId) : undefined,
    filters.mediaType === 'music'
      ? inArray(job.capability, ['audio.music', 'audio.music_long'])
      : filters.mediaType
        ? eq(job.mediaType, filters.mediaType)
        : undefined,
    filters.state ? eq(job.state, filters.state) : undefined,
    filters.from ? gte(job.createdAt, filters.from) : undefined,
    filters.to ? lt(job.createdAt, filters.to) : undefined
  );
}

/** Current jobs, attributed to the person who submitted, including workspace jobs. */
export async function getAdminGenerationTasks(
  filters: AdminGenerationFilters & { page?: number; limit?: number } = {}
) {
  const limit = Math.min(
    100,
    Math.max(
      1,
      Math.floor(Number.isFinite(filters.limit) ? filters.limit || 30 : 30)
    )
  );
  const page = Math.max(
    1,
    Math.floor(Number.isFinite(filters.page) ? filters.page || 1 : 1)
  );
  const rows: AdminGenerationRow[] = await db()
    .select({
      id: job.id,
      createdAt: job.createdAt,
      terminalAt: job.terminalAt,
      state: job.state,
      reservedCredits: job.creditsCharged,
      mediaType: job.mediaType,
      capability: job.capability,
      providerRoute: job.providerRoute,
      model: job.canonicalModelId,
      input: job.input,
      errorCode: job.errorCode,
      utmSource: user.utmSource,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        image: user.image,
      },
    })
    .from(job)
    .leftJoin(user, eq(job.createdByUserId, user.id))
    .where(conditions(filters))
    .orderBy(desc(job.createdAt), desc(job.id))
    .limit(limit)
    .offset((page - 1) * limit);

  return rows.map((row) => {
    let prompt = '';
    try {
      const input = JSON.parse(row.input);
      if (typeof input?.prompt === 'string') prompt = input.prompt;
    } catch {
      /* Legacy/malformed input must not hide a job from the audit list. */
    }
    return { ...row, prompt };
  });
}

/** Success requires the authoritative SUCCEEDED state; no inference from balance. */
export async function getAdminGenerationSummary(
  filters: AdminGenerationFilters = {}
) {
  const [row] = await db()
    .select({
      total: count(),
      succeeded:
        sql<number>`count(*) filter (where ${job.state} = 'SUCCEEDED')`.mapWith(
          Number
        ),
      firstSucceededAt: sql<
        string | null
      >`min(${job.terminalAt}) filter (where ${job.state} = 'SUCCEEDED')`,
    })
    .from(job)
    .where(conditions(filters));
  return {
    total: row?.total ?? 0,
    succeeded: row?.succeeded ?? 0,
    firstSucceededAt: row?.firstSucceededAt
      ? new Date(row.firstSucceededAt)
      : null,
  };
}
