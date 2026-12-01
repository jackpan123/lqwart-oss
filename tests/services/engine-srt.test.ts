/**
 * engine 的 .srt 产物链回归(0109,whisper 纯 JSON 产物开口子)。
 *
 * 链: fal 适配器把词级转写编成 `data:text/plain;base64,…` 放
 * unsignedUrls[0] → persistAsyncOutput 的 downloadContent 用 undici fetch
 * 拉回 → content-type `text/plain` → extForVideo 落 `.srt` 键。
 * 任何一环断掉(undici 不认 data:、text/plain 落回 .mp4),症状都是
 * 「供应商成功、我们这边一张失败卡」—— 与 audio_file 那次同形。
 */
import { describe, expect, it } from 'vitest';

import { srtTextToDataUrl } from '@/shared/lib/subtitles/srt';

import {
  contentTypeFromUrl,
  extForVideo,
} from '../../services/platform-executor/src/engine';

describe('engine .srt 产物链 (0109)', () => {
  it('extForVideo: text/plain 与 x-subrip 都落 srt,不再回 mp4', () => {
    expect(extForVideo('text/plain')).toBe('srt');
    expect(extForVideo('text/plain; charset=utf-8')).toBe('srt');
    expect(extForVideo('application/x-subrip')).toBe('srt');
    /* 未知类型仍回落 mp4,既有行为不动。 */
    expect(extForVideo('application/octet-stream')).toBe('mp4');
  });

  it('contentTypeFromUrl: .srt 后缀推回 text/plain', () => {
    expect(contentTypeFromUrl('https://media.example.com/x/y.srt')).toBe(
      'text/plain'
    );
    expect(
      contentTypeFromUrl('https://media.example.com/x/y.srt?sig=abc')
    ).toBe('text/plain');
  });

  it('undici fetch 下载 data: URL,并给出 text/plain 头', async () => {
    /* Node 24 的全局 fetch 就是 undici —— 与 executor 运行态同一实现。 */
    const srt = '1\n00:00:00,000 --> 00:00:01,500\n你好,世界。\n';
    const response = await fetch(srtTextToDataUrl(srt));
    expect(response.ok).toBe(true);
    const contentType = (response.headers.get('content-type') ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    /* 与 persistAsyncOutput 的判定同口径:非 opaque → 不再按 URL 扩展名推。 */
    expect(contentType).toBe('text/plain');
    expect(extForVideo(contentType)).toBe('srt');
    expect(await response.text()).toBe(srt);
  });
});
