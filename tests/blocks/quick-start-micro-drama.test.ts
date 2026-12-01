/**
 * micro-drama Quick Start 整部剧升级(S3)的纯函数钉:
 * MICRO_DRAMA_SERIES 的 brief 结构(系列名 / 集数×时长 / 总大纲 / 导入
 * 指引)与 buildSeriesPayload 的 series 载荷拼装(剧本、解析产物的进出)。
 */
import { describe, expect, it } from 'vitest';

import {
  buildSeriesPayload,
  quickStartSpec,
  type BriefContext,
} from '@/shared/blocks/director/quick-start-config';

const spec = quickStartSpec('micro-drama');

function ctx(overrides: Partial<BriefContext> = {}): BriefContext {
  return {
    text: {},
    assets: {},
    assetLists: {},
    references: {},
    characters: {},
    ...overrides,
  };
}

describe('micro-drama series buildBrief', () => {
  it('starts new series at five minutes while allowing an explicit short preview', () => {
    const duration = spec.fields.find((field) => field.key === 'episodeLength');
    expect(duration).toMatchObject({ defaultValue: '300s', min: 30, max: 600 });
    expect(spec.buildBrief(ctx())).toContain('Episodes: 5 × 300s');
    expect(spec.buildBrief(ctx({ text: { episodeLength: '30s' } }))).toContain(
      '× 30s'
    );
  });

  it('names the format, series, episode plan, outline and tone', () => {
    const brief = spec.buildBrief(
      ctx({
        text: {
          seriesName: 'Whisper',
          story: 'the whole season arc',
          episodes: '5',
          episodeLength: '60s',
          vibe: 'Romance',
        },
      })
    );
    expect(brief).toContain('micro-drama series');
    expect(brief).toContain('Series: Whisper');
    expect(brief).toContain('Episodes: 5 × 60s');
    expect(brief).toContain('Season outline: the whole season arc');
    expect(brief).toContain('Tone: Romance');
    expect(brief).not.toContain('read_series_script');
  });

  it('lists characters and, for an imported script, points to it without inlining it', () => {
    const script = 'FULL SCRIPT '.repeat(100);
    const brief = spec.buildBrief(
      ctx({
        text: {
          seriesName: 'Whisper',
          story: 'arc',
          episodes: '5',
          episodeLength: '60s',
          script,
        },
        characters: {
          characters: [
            {
              id: 'c1',
              label: 'Coco',
              kind: 'description',
              description: 'guarded barista',
            },
          ],
        },
      })
    );
    expect(brief).toContain('Characters:');
    expect(brief).toContain('- Coco: guarded barista');
    expect(brief).toContain('read it with read_series_script');
    expect(brief).not.toContain('FULL SCRIPT');
  });
});

describe('buildSeriesPayload', () => {
  const PARSED = {
    title: 'Whisper',
    logline: '',
    characters: [],
    locations: [],
    episodes: [{ index: 1, title: 'EP1', synopsis: '', sceneBeats: [] }],
  };

  it('表单值 → series 载荷(剧本与解析产物随行)', () => {
    const payload = buildSeriesPayload(
      spec.fields,
      {
        seriesName: 'Whisper',
        story: 'the arc',
        episodes: '10',
        episodeLength: '90s',
        script: 'x'.repeat(200),
      },
      PARSED
    );
    expect(payload).toEqual({
      name: 'Whisper',
      episodeCount: 10,
      episodeSeconds: 90,
      outline: 'the arc',
      scriptText: 'x'.repeat(200),
      parsed: PARSED,
    });
  });

  it('缺剧名 / 非剧品类回 undefined;缺省集数 5 × 300s', () => {
    expect(
      buildSeriesPayload(spec.fields, { story: 'arc' }, null)
    ).toBeUndefined();
    expect(
      buildSeriesPayload(quickStartSpec('short-film').fields, {}, null)
    ).toBeUndefined();

    const payload = buildSeriesPayload(
      spec.fields,
      { seriesName: 'W', story: 'arc' },
      null
    );
    expect(payload).toEqual({
      name: 'W',
      episodeCount: 5,
      episodeSeconds: 300,
      outline: 'arc',
    });
    expect(payload && 'scriptText' in payload).toBe(false);
    expect(payload && 'parsed' in payload).toBe(false);
  });

  it('预览里清空的分集标题落回自动编号(契约 title 下限 1)', () => {
    const payload = buildSeriesPayload(
      spec.fields,
      { seriesName: 'W', story: 'arc' },
      {
        ...PARSED,
        episodes: [{ index: 3, title: '   ', synopsis: '', sceneBeats: [] }],
      }
    );
    expect(payload!.parsed!.episodes[0]!.title).toBe('Episode 3');
  });
});
