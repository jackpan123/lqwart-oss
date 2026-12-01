/**
 * 导出尾段注入(S5)的纯函数半边:appendExportExtras 的片尾卡/下集预告
 * 拼序与 endMs 累加。钉的是"captions 末端参与 plan 的 durationMs=max"这套
 * 零渲染改动的延长机制 —— 位置错 1ms 或顺序反了,黑底卡就会盖住正片。
 *
 * 加载期纪律同 director-series.test.ts:`db()` / schema 按 mock 收口,
 * 纯函数本身不碰库。
 */
import { describe, expect, it, vi } from 'vitest';

import type { ExportSnapshot } from '@/platform/render/ffmpeg-plan';

vi.mock('@/core/db', () => ({
  db: () => {
    throw new Error('appendExportExtras 是纯函数,测试不该碰库');
  },
}));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const { appendExportExtras, DIRECTOR_END_CARD_MS, DIRECTOR_TEASER_MS } =
  await import('@/shared/models/director-export');

const MEDIA = 'https://media.example.com';

const baseSnapshot = (over: Partial<ExportSnapshot> = {}): ExportSnapshot => ({
  format: { width: 720, height: 1280, fps: 30, sampleRate: 48000 },
  video: [
    {
      url: `${MEDIA}/ep1-shot1.mp4`,
      timelineStartMs: 0,
      sourceInMs: 0,
      sourceOutMs: 5000,
      speed: 1,
      volume: 1,
      hasAudio: true,
    },
  ],
  bgm: [],
  vo: [],
  captions: [],
  ...over,
});

describe('appendExportExtras(S5 尾段注入)', () => {
  it('endCard:在各轨最大末端追加 2.5s 居中粗体白字卡,不碰视频轨', () => {
    const snapshot = baseSnapshot();
    appendExportExtras(
      snapshot,
      { endCard: true, nextEpisodeTeaser: false },
      null
    );
    expect(snapshot.video).toHaveLength(1);
    expect(snapshot.captions).toEqual([
      {
        timelineStartMs: 5000,
        durationMs: DIRECTOR_END_CARD_MS,
        text: 'Made with lqwart',
        fontSize: 42,
        color: '#FFFFFF',
        fontWeight: 'bold',
        x: 0.5,
        y: 0.5,
      },
    ]);
  });

  it('endMs 取各轨(含 bgm/vo/captions)末端最大值,不是只看视频轨', () => {
    const snapshot = baseSnapshot({
      bgm: [
        {
          url: `${MEDIA}/bgm.mp3`,
          timelineStartMs: 0,
          durationMs: 7000,
          volume: 1,
        },
      ],
      captions: [
        {
          timelineStartMs: 8000,
          durationMs: 1500,
          text: 'subtitle',
          fontSize: 24,
          color: '#FFFFFF',
          fontWeight: 'regular',
          x: 0.5,
          y: 0.9,
        },
      ],
    });
    appendExportExtras(
      snapshot,
      { endCard: true, nextEpisodeTeaser: false },
      null
    );
    expect(snapshot.captions[1].timelineStartMs).toBe(9500);
  });

  it('先预告后片尾卡:预告截窗与字幕同长,endMs 逐段累加', () => {
    const snapshot = baseSnapshot();
    appendExportExtras(
      snapshot,
      { endCard: true, nextEpisodeTeaser: true },
      {
        url: `${MEDIA}/ep2-shot1.mp4`,
        hasAudio: false,
        durationMs: DIRECTOR_TEASER_MS,
      }
    );
    expect(snapshot.video[1]).toEqual({
      url: `${MEDIA}/ep2-shot1.mp4`,
      timelineStartMs: 5000,
      sourceInMs: 0,
      sourceOutMs: DIRECTOR_TEASER_MS,
      speed: 1,
      volume: 1,
      hasAudio: false,
    });
    expect(snapshot.captions[0]).toMatchObject({
      timelineStartMs: 5000,
      durationMs: DIRECTOR_TEASER_MS,
      text: 'Next episode',
      fontWeight: 'bold',
      y: 0.15,
    });
    expect(snapshot.captions[1]).toMatchObject({
      timelineStartMs: 5000 + DIRECTOR_TEASER_MS,
      durationMs: DIRECTOR_END_CARD_MS,
      text: 'Made with lqwart',
    });
  });

  it('预告素材缺席(不过白名单/无下一集 → null):跳过预告,片尾卡仍在本体末端', () => {
    const snapshot = baseSnapshot();
    appendExportExtras(
      snapshot,
      { endCard: true, nextEpisodeTeaser: true },
      null
    );
    expect(snapshot.video).toHaveLength(1);
    expect(snapshot.captions).toHaveLength(1);
    expect(snapshot.captions[0].timelineStartMs).toBe(5000);
  });

  it('空视频轨(没有可导本体)不拼尾段 —— 空时间线返 null 的语义不翻转', () => {
    const snapshot = baseSnapshot({ video: [] });
    appendExportExtras(
      snapshot,
      { endCard: true, nextEpisodeTeaser: true },
      { url: `${MEDIA}/ep2-shot1.mp4`, hasAudio: false, durationMs: 3000 }
    );
    expect(snapshot.video).toHaveLength(0);
    expect(snapshot.captions).toHaveLength(0);
  });

  it('两个开关全关:快照原样', () => {
    const snapshot = baseSnapshot();
    appendExportExtras(
      snapshot,
      { endCard: false, nextEpisodeTeaser: false },
      null
    );
    expect(snapshot.video).toHaveLength(1);
    expect(snapshot.captions).toHaveLength(0);
  });

  it('预告短于 3s(模型层已按 metadata 夹过):截窗与字幕跟实际时长走', () => {
    const snapshot = baseSnapshot();
    appendExportExtras(
      snapshot,
      { endCard: false, nextEpisodeTeaser: true },
      { url: `${MEDIA}/ep2-shot1.mp4`, hasAudio: true, durationMs: 1200 }
    );
    expect(snapshot.video[1].sourceOutMs).toBe(1200);
    expect(snapshot.captions[0].durationMs).toBe(1200);
  });
});
