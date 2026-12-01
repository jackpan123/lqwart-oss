/**
 * 长剧本导入契约(0108/S3)的 round-trip 钉子:解析入参 / 解析产物 /
 * 建剧载荷的边界(剧本 100~50000 字、1~40 集、单集 30~600 秒),以及
 * safeExtend 后基座 DirectorStoryCreateInput 的 superRefine 仍然生效。
 */
import { describe, expect, it } from 'vitest';

import { DirectorEpisodeList } from '@/shared/contracts/director';
import {
  DIRECTOR_SCRIPT_TEXT_MAX,
  DIRECTOR_SCRIPT_TEXT_MIN,
  DirectorStoryCreateWithSeries,
  ScriptParseInput,
  ScriptParseOutput,
} from '@/shared/contracts/director-script';

const LONG_TEXT = 'a'.repeat(DIRECTOR_SCRIPT_TEXT_MIN);

describe('ScriptParseInput', () => {
  it('收下最小入参;剧本短于 100 / 长于 50000 拒', () => {
    expect(ScriptParseInput.safeParse({ text: LONG_TEXT }).success).toBe(true);
    expect(
      ScriptParseInput.safeParse({
        text: 'a'.repeat(DIRECTOR_SCRIPT_TEXT_MIN - 1),
      }).success
    ).toBe(false);
    expect(
      ScriptParseInput.safeParse({
        text: 'a'.repeat(DIRECTOR_SCRIPT_TEXT_MAX + 1),
      }).success
    ).toBe(false);
  });

  it('targetEpisodes supports 80 episodes and rejects overflow; duration remains bounded', () => {
    expect(
      ScriptParseInput.safeParse({
        text: LONG_TEXT,
        targetEpisodes: 80,
        episodeSeconds: 600,
        language: 'zh',
      }).success
    ).toBe(true);
    expect(
      ScriptParseInput.safeParse({ text: LONG_TEXT, targetEpisodes: 0 }).success
    ).toBe(false);
    expect(
      ScriptParseInput.safeParse({ text: LONG_TEXT, targetEpisodes: 81 })
        .success
    ).toBe(false);
    expect(
      ScriptParseInput.safeParse({ text: LONG_TEXT, targetEpisodes: 2.5 })
        .success
    ).toBe(false);
    expect(
      ScriptParseInput.safeParse({ text: LONG_TEXT, episodeSeconds: 29 })
        .success
    ).toBe(false);
    expect(
      ScriptParseInput.safeParse({ text: LONG_TEXT, episodeSeconds: 601 })
        .success
    ).toBe(false);
  });
});

const PARSED_OK = {
  title: 'Whisper',
  logline: 'A barista keeps finding cryptic notes in coffee cups.',
  characters: [
    {
      name: 'Coco',
      personality: 'guarded but curious',
      appearance: 'bob haircut, apron',
      suggestedVoiceHint: 'young female, bright Mandarin',
    },
  ],
  locations: [{ name: 'Corner Cafe', description: 'downtown, rainy windows' }],
  episodes: [
    {
      index: 1,
      title: 'The First Note',
      synopsis: 'Coco finds a note in a cup.',
      sceneBeats: ['open on cafe', 'note in cup', 'she looks up'],
    },
  ],
};

describe('ScriptParseOutput', () => {
  it('收下典型解析产物', () => {
    const parsed = ScriptParseOutput.parse(PARSED_OK);
    expect(parsed.characters[0]?.name).toBe('Coco');
    expect(parsed.episodes[0]?.sceneBeats).toHaveLength(3);
  });

  it('空 episodes / 空 title / 集号 0 一律拒', () => {
    expect(
      ScriptParseOutput.safeParse({ ...PARSED_OK, episodes: [] }).success
    ).toBe(false);
    expect(
      ScriptParseOutput.safeParse({ ...PARSED_OK, title: '' }).success
    ).toBe(false);
    expect(
      ScriptParseOutput.safeParse({
        ...PARSED_OK,
        episodes: [{ ...PARSED_OK.episodes[0], index: 0 }],
      }).success
    ).toBe(false);
  });
});

describe('five-minute episode plans', () => {
  it('accepts 300 seconds through parsing, creation and episode-list contracts', () => {
    expect(
      ScriptParseInput.parse({ text: LONG_TEXT, episodeSeconds: 300 })
        .episodeSeconds
    ).toBe(300);
    const series = {
      name: '回声来电',
      episodeCount: 1,
      episodeSeconds: 300,
      outline: '林夏验证电话并作出选择。',
    };
    expect(
      DirectorStoryCreateWithSeries.parse({ brief: '制作第一集', series })
        .series?.episodeSeconds
    ).toBe(300);
    expect(
      DirectorEpisodeList.parse({
        items: [],
        plan: { ...series, episodes: [] },
      }).plan?.episodeSeconds
    ).toBe(300);
  });
  it('keeps short preview plans valid and rejects fractional or overlong runtimes', () => {
    expect(
      ScriptParseInput.safeParse({ text: LONG_TEXT, episodeSeconds: 30 })
        .success
    ).toBe(true);
    expect(
      ScriptParseInput.safeParse({ text: LONG_TEXT, episodeSeconds: 300.5 })
        .success
    ).toBe(false);
    expect(
      ScriptParseInput.safeParse({ text: LONG_TEXT, episodeSeconds: 601 })
        .success
    ).toBe(false);
  });
});

describe('DirectorStoryCreateWithSeries', () => {
  const SERIES_OK = {
    name: 'My Series',
    episodeCount: 5,
    episodeSeconds: 60,
    outline: 'the whole season arc',
  };

  it('带 series 的建剧载荷收下;series 的每个字段逐个校验', () => {
    expect(
      DirectorStoryCreateWithSeries.safeParse({
        brief: 'hi',
        series: SERIES_OK,
      }).success
    ).toBe(true);
    expect(
      DirectorStoryCreateWithSeries.safeParse({
        brief: 'hi',
        series: { ...SERIES_OK, episodeCount: 0 },
      }).success
    ).toBe(false);
    expect(
      DirectorStoryCreateWithSeries.safeParse({
        brief: 'hi',
        series: { ...SERIES_OK, episodeSeconds: 601 },
      }).success
    ).toBe(false);
    expect(
      DirectorStoryCreateWithSeries.safeParse({
        brief: 'hi',
        series: { ...SERIES_OK, name: '' },
      }).success
    ).toBe(false);
    expect(
      DirectorStoryCreateWithSeries.safeParse({
        brief: 'hi',
        series: { ...SERIES_OK, outline: '' },
      }).success
    ).toBe(false);
  });

  it('解析产物挂进 series.parsed;坏形状拒', () => {
    expect(
      DirectorStoryCreateWithSeries.safeParse({
        brief: 'hi',
        series: {
          ...SERIES_OK,
          episodeCount: 1,
          scriptText: 'x'.repeat(200),
          parsed: PARSED_OK,
        },
      }).success
    ).toBe(true);
    expect(
      DirectorStoryCreateWithSeries.safeParse({
        brief: 'hi',
        series: { ...SERIES_OK, parsed: { title: 't' } },
      }).success
    ).toBe(false);
  });

  it('拒绝解析集数与计划集数不一致的建剧请求', () => {
    expect(
      DirectorStoryCreateWithSeries.safeParse({
        brief: 'hi',
        series: { ...SERIES_OK, episodeCount: 2, parsed: PARSED_OK },
      }).success
    ).toBe(false);
  });

  it('不带 series 与基座同行为;基座 superRefine 仍生效', () => {
    expect(
      DirectorStoryCreateWithSeries.safeParse({ brief: 'hi' }).success
    ).toBe(true);
    expect(DirectorStoryCreateWithSeries.safeParse({ brief: '' }).success).toBe(
      false
    );
    expect(
      DirectorStoryCreateWithSeries.safeParse({ brief: '', empty: true })
        .success
    ).toBe(true);
  });
});
