import { describe, expect, it } from 'vitest';

import { ContinuityFacts } from '@/shared/contracts/director-continuity';
import {
  segmentVideoReferences,
  type DirectorScenePlanInput,
} from '@/shared/contracts/director-scene-plan';
import {
  segmentContinuityContext,
  withContinuityHeader,
} from '@/shared/lib/director-continuity';

const fact = (key: string, value: string) => ({ key, value });
const row = (
  id: string,
  startMs: number,
  opening = [] as ReturnType<typeof fact>[],
  closing = [] as ReturnType<typeof fact>[]
) => ({
  shotId: id,
  purpose: 'insert' as const,
  startMs,
  endMs: startMs + 4000,
  dialogueClipIds: [],
  referenceVersionIds: [],
  characters: [],
  entryAction: '林晚站在柜台内',
  exitAction: '老陈点头',
  segment: {
    durationSec: 4,
    cuts: [{ index: 1, framing: '中景', camera: '固定', action: '点头' }],
    continuity: { opening, closing },
  },
});
const plan = (): DirectorScenePlanInput => ({
  mode: 'multi_ref',
  sceneStartMs: 0,
  targetDurationMs: 12000,
  locationAnchorId: 'store',
  continuity: { lockedFacts: [fact('时钟', '8:38')], reviewedViewUrls: [] },
  shots: [
    row('one', 0, [], [fact('林晚位置', '柜台内侧'), fact('车票', '台面上')]),
    row('two', 4000, [], [fact('车票', '林晚手中')]),
    row('three', 8000),
  ],
});

describe('planned continuity checks', () => {
  it('carries all unchanged facts across multiple segments and applies explicit endings', () => {
    const check = segmentContinuityContext(plan(), 'three');
    expect(check.opening).toEqual([
      fact('林晚位置', '柜台内侧'),
      fact('车票', '林晚手中'),
    ]);
    expect(check.header).toContain('时钟：8:38');
    expect(check.errors).toEqual([]);
  });
  it('rejects silent position swaps at the boundary', () => {
    const p = plan();
    p.shots[1].segment!.continuity!.opening = [fact('林晚位置', '柜台外侧')];
    expect(segmentContinuityContext(p, 'two').errors[0]).toContain(
      'previous ending'
    );
  });
  it('allows a documented transition but still enforces fixed scene facts', () => {
    const p = plan();
    p.shots[1].segment!.continuity = {
      opening: [fact('林晚位置', '柜台外侧')],
      closing: [fact('时钟', '8:30')],
      breakReason: '林晚绕过柜台走到外侧',
    };
    const check = segmentContinuityContext(p, 'two');
    expect(check.errors).toHaveLength(1);
    expect(check.errors[0]).toContain('8:38');
  });
  it('does not reuse a prior state after an explicit scene transition', () => {
    const p = plan();
    p.shots[1].segment!.continuity = {
      opening: [],
      closing: [],
      breakReason: '次日',
    };
    expect(segmentContinuityContext(p, 'three').opening).toEqual([]);
  });
  it('uses chronological order, never the array insertion order', () => {
    const p = plan();
    p.shots.reverse();
    expect(segmentContinuityContext(p, 'three').opening).toContainEqual(
      fact('车票', '林晚手中')
    );
  });
  it('keeps legacy actions as fallback and reports the evidence limitation', () => {
    const p = plan();
    delete p.continuity;
    p.shots.forEach((s) => delete s.segment!.continuity);
    const check = segmentContinuityContext(p, 'two');
    expect(check.header).toContain('承接上一段结束动作：老陈点头');
    expect(check.warnings).toHaveLength(2);
  });
  it('replaces stale generated headers without changing dialogue', () => {
    const body = '林晚：“他说过，下雨的夜晚会回来。”';
    const prompt = withContinuityHeader(
      withContinuityHeader(body, 'old'),
      'new'
    );
    expect(prompt).not.toContain('old');
    expect(prompt).toContain(body);
    expect(prompt.match(/\[LQW_CONTINUITY\]/g)).toHaveLength(1);
  });
  it('rejects ambiguous duplicate fact keys', () => {
    expect(
      ContinuityFacts.safeParse([fact('时钟', '8:38'), fact('时钟', '8:30')])
        .success
    ).toBe(false);
  });
});

describe('reviewed scene references', () => {
  const refs = [
    {
      role: 'scene' as const,
      anchorId: 'store',
      name: '便利店',
      url: 'https://m.test/main.png',
    },
    {
      role: 'character' as const,
      anchorId: 'lin',
      name: '林晚',
      url: 'https://m.test/lin.png',
    },
    {
      role: 'scene_view' as const,
      anchorId: 'store',
      name: '多视角',
      url: 'https://m.test/views.png',
    },
  ];
  it('excludes unreviewed multi-view sheets', () => {
    const r = segmentVideoReferences(refs, 10);
    expect(r.ok && r.urls).toEqual(refs.slice(0, 2).map((r) => r.url));
  });
  it('includes only the exact reviewed URL; replacing a view invalidates review', () => {
    expect(
      segmentVideoReferences(refs, 10, ['https://m.test/old.png'])
    ).toMatchObject({ urls: refs.slice(0, 2).map((r) => r.url) });
    expect(segmentVideoReferences(refs, 10, [refs[2].url])).toMatchObject({
      urls: refs.map((r) => r.url),
    });
  });
  it('never drops a character to make room for an auxiliary view', () => {
    expect(segmentVideoReferences(refs, 1, [refs[2].url])).toMatchObject({
      ok: false,
    });
    expect(segmentVideoReferences(refs, 2, [refs[2].url])).toMatchObject({
      urls: refs.slice(0, 2).map((r) => r.url),
    });
  });
});
