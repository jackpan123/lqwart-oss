import { describe, expect, it } from 'vitest';

import { readDirectorSeriesScript } from '@/shared/models/director-series-script';

const doc = {
  outline: '三集悬疑',
  fullText: '林夏：先验证电话。' + '甲'.repeat(5000) + '陈默：不要烧掉证据。',
  parsedJson: {
    episodes: [
      {
        index: 1,
        title: 'EP1',
        synopsis: '验证来电',
        sceneBeats: ['测试预测', '保留证据'],
      },
      {
        index: 2,
        title: 'EP2',
        synopsis: '追查信源',
        sceneBeats: ['主动追查'],
      },
    ],
  },
  episodeCount: 3,
  episodeSeconds: 300,
};

describe('director script source reads', () => {
  it('makes the full script discoverable from an episode summary without replaying it automatically', () => {
    const result = readDirectorSeriesScript(doc, { episode: 1 });
    expect(result).toMatchObject({
      ok: true,
      title: 'EP1',
      sceneBeats: ['测试预测', '保留证据'],
      sourceTextLength: doc.fullText.length,
      sourceRead: { episode: 1, offset: 0 },
    });
    expect(result).not.toHaveProperty('text');
  });
  it('honors offset when episode is present and reads every original character once through bounded pages', () => {
    const first = readDirectorSeriesScript(doc, { episode: 1, offset: 0 });
    expect(first).toMatchObject({
      ok: true,
      episode: 1,
      title: 'EP1',
      sourceScope: 'full_series',
      offset: 0,
      nextOffset: 4000,
    });
    expect('text' in first && first.text?.length).toBe(4000);
    const last = readDirectorSeriesScript(doc, { episode: 1, offset: 4000 });
    expect(last).toMatchObject({ nextOffset: null });
    expect(
      ('text' in first ? first.text ?? '' : '') + ('text' in last ? last.text ?? '' : '')
    ).toBe(doc.fullText);
  });
  it('supports legacy JSON strings, text-only documents and an explicit end offset', () => {
    expect(
      readDirectorSeriesScript(
        { ...doc, parsedJson: JSON.stringify(doc.parsedJson) },
        { episode: 2 }
      )
    ).toMatchObject({ title: 'EP2' });
    expect(
      readDirectorSeriesScript({ ...doc, parsedJson: '{bad json' }, {})
    ).toMatchObject({
      text: doc.fullText.slice(0, 4000),
      sourceScope: 'full_series',
    });
    expect(readDirectorSeriesScript(doc, { offset: 99999 })).toMatchObject({
      text: '',
      offset: doc.fullText.length,
      nextOffset: null,
    });
    expect(readDirectorSeriesScript(doc, { episode: 9 })).toMatchObject({
      ok: false,
      error: 'not_found',
    });
  });
});
