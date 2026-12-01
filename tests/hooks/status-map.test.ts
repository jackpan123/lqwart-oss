// @vitest-environment jsdom
/**
 * mapKernelState 全州映射表(对照 schema.postgres.ts JOB_STATES 11 州,
 * 只对照不 import——与被测文件同一纪律)。
 */
import { describe, expect, it } from 'vitest';

import {
  isTerminalUiStatus,
  mapKernelState,
  type JobUiStatus,
} from '@/shared/lib/job-status-map';

const FULL_TABLE: Array<[string, JobUiStatus]> = [
  ['ACCEPTED', 'pending'],
  ['QUEUED', 'pending'],
  ['DISPATCHING', 'generating'],
  ['RUNNING', 'generating'],
  ['RECONCILING', 'generating'],
  ['QUARANTINED', 'generating'],
  ['SUSPENDED', 'generating'],
  ['SUCCEEDED', 'completed'],
  ['FAILED', 'failed'],
  ['CANCELED', 'failed'],
  ['EXPIRED', 'failed'],
];

describe('mapKernelState', () => {
  it.each(FULL_TABLE)('%s → %s', (state, expected) => {
    expect(mapKernelState(state)).toBe(expected);
  });

  it('未知态保守归 generating(前向兼容内核新态)', () => {
    expect(mapKernelState('SOME_FUTURE_STATE')).toBe('generating');
    expect(mapKernelState('')).toBe('generating');
    // 大小写敏感:非权威写法一律按未知处理,不猜。
    expect(mapKernelState('succeeded')).toBe('generating');
  });
});

describe('isTerminalUiStatus', () => {
  it('completed/failed 为终态,pending/generating 非终态', () => {
    expect(isTerminalUiStatus('completed')).toBe(true);
    expect(isTerminalUiStatus('failed')).toBe(true);
    expect(isTerminalUiStatus('pending')).toBe(false);
    expect(isTerminalUiStatus('generating')).toBe(false);
  });
});
