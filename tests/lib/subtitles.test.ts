import { describe, expect, it } from 'vitest';

import {
  cuesForClip,
  cuesFromWords,
  normalizeWords,
  type TranscriptWord,
} from '@/shared/lib/subtitles/cues';
import {
  formatSrt,
  formatTimestampMs,
  formatVtt,
  parseSrt,
  parseTimestampMs,
  parseVtt,
  sniffSubtitleFormat,
  srtTextToDataUrl,
} from '@/shared/lib/subtitles/srt';

function word(startMs: number, endMs: number, text: string): TranscriptWord {
  return { startMs, endMs, text };
}

describe('subtitles/cues normalizeWords', () => {
  it('trims, drops empty/inverted words and sorts by start', () => {
    const words = normalizeWords([
      word(200, 400, ' b '),
      word(0, 100, 'a'),
      word(500, 500, 'dropped'),
      word(800, 700, 'inverted'),
      word(300, 350, '   '),
    ]);
    expect(words).toEqual([word(0, 100, 'a'), word(200, 400, 'b')]);
  });
});

describe('subtitles/cues cuesFromWords', () => {
  it('groups latin words up to 42 chars and extends short cues to 800ms', () => {
    const cues = cuesFromWords([
      word(0, 300, 'Hello'),
      word(300, 600, 'world,'),
      word(650, 900, 'this'),
      word(900, 1200, 'is'),
      word(1200, 1500, 'captions.'),
    ]);
    expect(cues).toHaveLength(1);
    expect(cues[0].text).toBe('Hello world, this is captions.');
    /* 词尾停在 1500ms,不足 800ms 下限要向后补 —— 这里 1500 > 800 不补。 */
    expect(cues[0]).toMatchObject({ startMs: 0, endMs: 1500 });
  });

  it('pads a sub-800ms cue but never overruns the next cue start', () => {
    const cues = cuesFromWords([
      word(0, 100, 'Hi.'),
      word(2_000, 2_400, 'Back'),
    ]);
    expect(cues[0]).toMatchObject({ startMs: 0, endMs: 800 });
    expect(cues[1]).toMatchObject({ startMs: 2_000, endMs: 2_800 });
  });

  it('breaks after strong sentence punctuation', () => {
    const cues = cuesFromWords([
      word(0, 400, 'Stop.'),
      word(410, 800, 'Go'),
      word(800, 1_000, 'now'),
    ]);
    expect(cues).toHaveLength(2);
    expect(cues[0].text).toBe('Stop.');
    expect(cues[1].text).toBe('Go now');
  });

  it('breaks on a >500ms pause even mid-sentence', () => {
    const cues = cuesFromWords([
      word(0, 300, 'one'),
      word(1_000, 1_300, 'two'),
    ]);
    expect(cues).toHaveLength(2);
  });

  it('caps latin cues at 42 chars', () => {
    const words = 'abcdefghij klmnop qrstuv wxyz abcdef ghijkl mnopqr'
      .split(' ')
      .map((text, i) => word(i * 400, i * 400 + 300, text));
    const cues = cuesFromWords(words);
    expect(cues.length).toBeGreaterThan(1);
    for (const cue of cues) expect(cue.text.length).toBeLessThanOrEqual(42);
  });

  it('caps CJK cues at 14 chars and joins without spaces', () => {
    const words = '今 天 我 们 去 公 园 散 步 然 后 回 家 吃 饭 吧'
      .split(' ')
      .map((text, i) => word(i * 300, i * 300 + 250, text));
    const cues = cuesFromWords(words);
    expect(cues.length).toBeGreaterThan(1);
    for (const cue of cues) {
      expect(cue.text.length).toBeLessThanOrEqual(14);
      expect(cue.text).not.toContain(' ');
    }
    /* 前 11 个字进第一条:第 12 个字(家,3550ms 收尾)撞 3.5s 时长上限。 */
    expect(cues[0].text).toBe('今天我们去公园散步然后');
  });

  it('closes a cue once it outgrows 3.5s even without punctuation', () => {
    const words = Array.from({ length: 10 }, (_, i) =>
      word(i * 700, i * 700 + 500, `w${i}`)
    );
    const cues = cuesFromWords(words);
    for (const cue of cues) {
      expect(cue.endMs - cue.startMs).toBeLessThanOrEqual(3_500);
    }
  });
});

describe('subtitles/cues cuesForClip (clip offset math)', () => {
  const clip = {
    timelineStartMs: 10_000,
    sourceInMs: 2_000,
    sourceOutMs: 6_000,
    durationMs: 4_000,
  };

  it('shifts source ms onto the timeline and crops outside the window', () => {
    const cues = cuesForClip(
      [
        word(0, 500, 'before.'),
        word(2_100, 2_400, 'hello'),
        word(2_400, 2_700, 'world.'),
        word(7_000, 7_500, 'after.'),
      ],
      clip
    );
    /* before(0-500)与 after(7000-7500)都在 [2000,6000) 窗外,整条不进。 */
    expect(cues).toHaveLength(1);
    /* 2_100 − 2_000 + 10_000 = 10_100。 */
    expect(cues[0].startMs).toBe(10_100);
    expect(cues[0].text).toBe('hello world.');
  });

  it('keeps a word that merely straddles the window edge', () => {
    const cues = cuesForClip([word(1_800, 2_200, 'edge')], clip);
    expect(cues).toHaveLength(1);
    expect(cues[0].startMs).toBe(10_000);
  });

  it('defaults sourceIn to 0 and derives the window from durationMs', () => {
    const cues = cuesForClip([word(0, 400, 'a.'), word(9_000, 9_400, 'b.')], {
      timelineStartMs: 5_000,
      durationMs: 3_000,
    });
    expect(cues).toHaveLength(1);
    expect(cues[0].startMs).toBe(5_000);
  });

  it('scales sped-up video captions and clamps to the cut end', () => {
    const cues = cuesForClip([word(5500, 6500, 'last.')], {
      ...clip,
      speed: 2,
    });
    expect(cues[0].startMs).toBe(11750);
    expect(cues[0].endMs).toBe(12000);
  });

  it('returns nothing for an empty transcript', () => {
    expect(cuesForClip([], clip)).toEqual([]);
  });
});

describe('subtitles/srt format/parse round-trip', () => {
  const cues = [
    { startMs: 0, endMs: 1_500, text: 'Hello world.' },
    { startMs: 61_000, endMs: 63_200, text: '第二行\n带换行' },
    { startMs: 3_661_234, endMs: 3_662_000, text: 'one hour in' },
  ];

  it('formats timestamps as HH:MM:SS,mmm', () => {
    expect(formatTimestampMs(0)).toBe('00:00:00,000');
    expect(formatTimestampMs(61_000)).toBe('00:01:01,000');
    expect(formatTimestampMs(3_661_234)).toBe('01:01:01,234');
    expect(formatTimestampMs(3_661_234, '.')).toBe('01:01:01.234');
  });

  it('parses timestamps with comma or dot, optional hours', () => {
    expect(parseTimestampMs('00:01:01,000')).toBe(61_000);
    expect(parseTimestampMs('01:01:01.234')).toBe(3_661_234);
    expect(parseTimestampMs('01:01.500')).toBe(61_500);
    expect(parseTimestampMs('00:00:10.5')).toBe(10_500);
    expect(parseTimestampMs('garbage')).toBeNull();
    expect(parseTimestampMs('00:99:01,000')).toBeNull();
  });

  it('SRT round-trips cues', () => {
    const text = formatSrt(cues);
    expect(text).toContain('00:00:00,000 --> 00:00:01,500');
    expect(parseSrt(text)).toEqual(cues);
  });

  it('VTT round-trips cues', () => {
    const text = formatVtt(cues);
    expect(text.startsWith('WEBVTT')).toBe(true);
    expect(parseVtt(text)).toEqual(cues);
  });

  it('parseSrt skips malformed blocks and numeric indices', () => {
    const text =
      '1\n00:00:00,000 --> 00:00:01,000\nGood\n\n' +
      'not-a-timing line\nno arrow here\n\n' +
      '00:00:02,000 --> 00:00:03,500\nNo index block\n';
    expect(parseSrt(text)).toEqual([
      { startMs: 0, endMs: 1_000, text: 'Good' },
      { startMs: 2_000, endMs: 3_500, text: 'No index block' },
    ]);
  });

  it('parseVtt skips NOTE/STYLE blocks and cue identifiers', () => {
    const text =
      'WEBVTT - imported\n\n' +
      'NOTE this is a comment\n\n' +
      'STYLE\n::cue { color: white }\n\n' +
      'cue-id-1\n00:00:01.000 --> 00:00:02.000 position:10% align:start\nHi\n';
    expect(parseVtt(text)).toEqual([
      { startMs: 1_000, endMs: 2_000, text: 'Hi' },
    ]);
  });

  it('sniffs srt / vtt / garbage', () => {
    expect(
      sniffSubtitleFormat('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nx')
    ).toBe('vtt');
    expect(sniffSubtitleFormat('1\n00:00:01,000 --> 00:00:02,000\nx')).toBe(
      'srt'
    );
    expect(sniffSubtitleFormat('plain text')).toBeNull();
  });

  it('encodes SRT text as a data: URL that undici fetch can read back', async () => {
    /* 回归钉:executor 的 downloadContent 走 undici fetch,whisper 的 .srt
       产物全靠 data: URL 这一口 —— Node 24 不认它就是全链路失败。 */
    const srt = formatSrt(cues);
    const url = srtTextToDataUrl(srt);
    expect(url.startsWith('data:text/plain;base64,')).toBe(true);
    const response = await fetch(url);
    expect(response.ok).toBe(true);
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(await response.text()).toBe(srt);
  });
});
