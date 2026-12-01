/**
 * CAS-only job state machine (ADR 0002 §2.2; §9.2 of the platform design).
 *
 * Port of the validated job-store.ts SEMANTICS: every externally meaningful
 * transition is a conditional UPDATE ... WHERE state = expected, and the
 * caller branches on whether exactly one row changed. Duplicate, delayed,
 * or illegal events can therefore never mutate settled state — D1's single
 * writer serializes the race, the predicate decides the winner.
 */
import { and, eq } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';

import type { KernelDb } from './accept';

export type JobState = (typeof schema.JOB_STATES)[number];

export const TERMINAL_STATES: readonly JobState[] = [
  'SUCCEEDED',
  'FAILED',
  'CANCELED',
  'EXPIRED',
];

/** Legal edges (§9.2 incl. required recovery edges). */
const LEGAL: Record<JobState, readonly JobState[]> = {
  ACCEPTED: ['QUEUED', 'CANCELED', 'EXPIRED'],
  QUEUED: ['DISPATCHING', 'CANCELED', 'EXPIRED'],
  DISPATCHING: ['RUNNING', 'FAILED', 'RECONCILING', 'CANCELED'],
  RUNNING: [
    'SUCCEEDED',
    'FAILED',
    'RECONCILING',
    'QUARANTINED',
    'SUSPENDED',
    'CANCELED',
  ],
  RECONCILING: ['SUCCEEDED', 'FAILED', 'DISPATCHING', 'EXPIRED'],
  QUARANTINED: ['SUCCEEDED', 'FAILED'],
  SUSPENDED: ['QUEUED', 'EXPIRED'],
  SUCCEEDED: [],
  FAILED: [],
  CANCELED: [],
  EXPIRED: [],
};

export const isTerminal = (state: JobState): boolean =>
  TERMINAL_STATES.includes(state);

export const isLegalTransition = (from: JobState, to: JobState): boolean =>
  LEGAL[from]?.includes(to) ?? false;

export interface TransitionPatch {
  errorCode?: string;
  errorMessage?: string;
  currentInstanceId?: string;
  attemptCount?: number;
}

/**
 * CAS transition: returns true iff THIS call moved the job from -> to.
 * An illegal edge is a programming error and throws; a lost race returns
 * false and the caller re-reads authoritative state.
 */
export async function transitionJob(
  db: KernelDb,
  jobId: string,
  from: JobState,
  to: JobState,
  patch: TransitionPatch = {}
): Promise<boolean> {
  if (!isLegalTransition(from, to)) {
    throw new Error(`illegal job transition ${from} -> ${to}`);
  }
  const rows = await db
    .update(schema.job)
    .set({
      state: to,
      updatedAt: new Date(),
      ...(isTerminal(to) ? { terminalAt: new Date() } : {}),
      ...patch,
    })
    .where(and(eq(schema.job.id, jobId), eq(schema.job.state, from)))
    .returning({ id: schema.job.id });
  return rows.length === 1;
}

/** The CAS transition as a transaction item (guarded composition). */
export function transitionJobQuery(
  db: KernelDb,
  jobId: string,
  from: JobState,
  to: JobState,
  patch: TransitionPatch = {}
) {
  if (!isLegalTransition(from, to)) {
    throw new Error(`illegal job transition ${from} -> ${to}`);
  }
  return db
    .update(schema.job)
    .set({
      state: to,
      updatedAt: new Date(),
      ...(isTerminal(to) ? { terminalAt: new Date() } : {}),
      ...patch,
    })
    .where(and(eq(schema.job.id, jobId), eq(schema.job.state, from)));
}
