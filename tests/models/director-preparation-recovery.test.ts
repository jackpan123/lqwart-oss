import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  append: vi.fn(),
  readState: vi.fn(),
  stop: vi.fn(),
  charge: vi.fn(),
  stream: vi.fn(),
}));
vi.mock('ai', () => ({
  tool: (value: unknown) => value,
  stepCountIs: vi.fn(),
  streamText: mocks.stream,
}));
vi.mock('@/shared/models/director-agent', () => ({
  appendDirectorAgentEvents: mocks.append,
  listDirectorAgentEvents: vi.fn(async () => []),
  readDirectorAgentTurnStop: mocks.stop,
  touchDirectorAgentTurn: vi.fn(async () => true),
  clearDirectorAgentPendingResume: vi.fn(),
  writeDirectorAgentPendingResume: vi.fn(),
}));
vi.mock('@/platform/planning/graph-state-store', () => ({
  readPlanningGraphState: vi.fn(async () => ({ outcome: 'missing' })),
  writePlanningGraphState: vi.fn(async () => undefined),
}));
vi.mock('@/shared/models/director-agent-billing', () => ({
  AGENT_TURN_MIN_CREDITS: 10,
  chargeDirectorAgentTurn: mocks.charge,
}));
vi.mock('@/shared/models/director-media-tools', () => ({
  readDirectorProjectState: mocks.readState,
  submitDirectorGeneration: vi.fn(),
  landShotVersionFromJob: vi.fn(),
  landTrackClipFromJob: vi.fn(),
}));

const { runDirectorPlanningTurn } = await import('@/platform/planning/runner');
const events: { kind: string; payload: any }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  events.length = 0;
  mocks.readState.mockImplementation(() => new Promise(() => {}));
  mocks.stop.mockResolvedValue({
    stopRequestedAt: 0,
    turnStartedAt: Date.now(),
  });
  mocks.append.mockImplementation(async (_user, _session, batch) => {
    events.push(...batch);
    return { lastSeq: events.length + 1 };
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function run() {
  return runDirectorPlanningTurn({
    userId: 'u1',
    storyId: 'e1',
    sessionId: 's1',
    sessionLastSeq: 1,
    agentModel: 'test-model',
    autoMode: {
      enabled: false,
      level: 'full',
      gatePolicy: { soft: 'ask', credit: 'ask' },
    },
    text: 'Plan this episode',
    apiKey: 'test-key',
    preAppended: { lastSeq: 1 },
    turnStartedAt: Date.now(),
  });
}

describe('director preparation recovery', () => {
  it('finishes an unresponsive project read without calling or billing the model', async () => {
    const pending = run();
    await vi.advanceTimersByTimeAsync(60_001);
    await pending;
    expect(
      events.some(
        (e) =>
          e.kind === 'status' &&
          e.payload.title === 'Preparing your production…'
      )
    ).toBe(true);
    expect(events.find((e) => e.kind === 'error')?.payload.message).toContain(
      'took too long'
    );
    expect(mocks.stream).not.toHaveBeenCalled();
    expect(mocks.charge).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('honors stop while the project read is still pending', async () => {
    const started = Date.now();
    mocks.stop.mockResolvedValue({
      stopRequestedAt: started + 1,
      turnStartedAt: started,
    });
    const pending = run();
    await vi.advanceTimersByTimeAsync(6_000);
    await pending;
    expect(events.find((e) => e.kind === 'stopped')?.payload.reason).toBe(
      'user'
    );
    expect(events.some((e) => e.kind === 'error')).toBe(false);
    expect(mocks.stream).not.toHaveBeenCalled();
    expect(mocks.charge).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
