// @vitest-environment happy-dom
/**
 * 上传前的时长探测(`image-suite/upload-duration.ts`)。
 *
 * happy-dom 的 <audio>/<video> 不会真解码,这里把 `document.createElement`
 * 换成会按文件名剧本发 `loadedmetadata` / `error` 的假媒体元素
 * (`ok-<秒>` 发元数据、`err` 报错、`hang` 不吭声),钉的是**接线**:
 * 只探音频/视频、图片直接 null;表单里 `files` 与 `durations` 顺序对齐;
 * 全 null 就不带 `durations` 字段;objectURL 探完必 revoke;元数据不来就超时。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  appendUploadFiles,
  probeFileDurationMs,
} from '@/shared/blocks/image-suite/upload-duration';
import { ASSET_UPLOAD_DURATIONS_FIELD } from '@/shared/contracts/asset-uploads';

interface FakeMedia {
  preload: string;
  src: string;
  duration: number;
  onloadedmetadata: (() => void) | null;
  onerror: (() => void) | null;
  removeAttribute: ReturnType<typeof vi.fn>;
  load: ReturnType<typeof vi.fn>;
}

let created: { tag: string; media: FakeMedia }[] = [];
const realCreate = document.createElement.bind(document);
const revoke = vi.fn();
/* objectURL 里带上文件名,假元素的 src setter 从这里读剧本。 */
const create = vi.fn((blob: Blob) => `blob:${(blob as File).name}`);

function fakeMedia(): FakeMedia {
  let srcValue = '';
  const media = {
    preload: '',
    duration: NaN,
    onloadedmetadata: null,
    onerror: null,
    removeAttribute: vi.fn(),
    load: vi.fn(),
    get src() {
      return srcValue;
    },
    set src(value: string) {
      srcValue = value;
      const script = value.replace(/^blob:/, '').replace(/\.[a-z0-9]+$/i, '');
      queueMicrotask(() => {
        if (script.startsWith('ok-')) {
          media.duration = Number(script.slice(3));
          media.onloadedmetadata?.();
        } else if (script === 'err') {
          media.onerror?.();
        }
        // 'hang':什么都不发,靠超时
      });
    },
  } as FakeMedia;
  return media;
}

beforeEach(() => {
  created = [];
  revoke.mockClear();
  create.mockClear();
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: create,
    revokeObjectURL: revoke,
  });
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag !== 'audio' && tag !== 'video') return realCreate(tag);
    const media = fakeMedia();
    created.push({ tag, media });
    return media as unknown as HTMLElement;
  }) as typeof document.createElement);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const file = (name: string, type: string) => new File(['x'], name, { type });

describe('probeFileDurationMs', () => {
  it('音频走 <audio>、视频走 <video>,秒转毫秒四舍五入;图片不建元素直接 null', async () => {
    expect(await probeFileDurationMs(file('ok-6.4.wav', 'audio/wav'))).toBe(
      6400
    );
    expect(created.at(-1)?.tag).toBe('audio');
    expect(created.at(-1)?.media.preload).toBe('metadata');
    expect(await probeFileDurationMs(file('ok-31.4.mp4', 'video/mp4'))).toBe(
      31_400
    );
    expect(created.at(-1)?.tag).toBe('video');
    const before = created.length;
    expect(
      await probeFileDurationMs(file('photo.png', 'image/png'))
    ).toBeNull();
    expect(created.length).toBe(before);
  });

  it('报错回 null;每次探完摘 src 并 revoke objectURL', async () => {
    expect(await probeFileDurationMs(file('err.mp3', 'audio/mpeg'))).toBeNull();
    expect(create).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith('blob:err.mp3');
    expect(created.at(-1)?.media.removeAttribute).toHaveBeenCalledWith('src');
  });

  it('元数据一直不来 → 4s 超时回 null(不挂住上传)', async () => {
    vi.useFakeTimers();
    const pending = probeFileDurationMs(file('hang.webm', 'audio/webm'));
    await vi.advanceTimersByTimeAsync(4000);
    expect(await pending).toBeNull();
    expect(revoke).toHaveBeenCalledTimes(1);
  });
});

describe('appendUploadFiles', () => {
  it('files 与 durations 同序对齐;探不到的位置是 null', async () => {
    const form = new FormData();
    await appendUploadFiles(form, [
      file('ok-6.wav', 'audio/wav'),
      file('photo.png', 'image/png'),
      file('ok-2.5.mp4', 'video/mp4'),
    ]);
    expect(form.getAll('files').map((f) => (f as File).name)).toEqual([
      'ok-6.wav',
      'photo.png',
      'ok-2.5.mp4',
    ]);
    expect(form.get(ASSET_UPLOAD_DURATIONS_FIELD)).toBe(
      JSON.stringify([6000, null, 2500])
    );
  });

  it('全是图片(全 null)就不带 durations 字段', async () => {
    const form = new FormData();
    await appendUploadFiles(form, [file('a.png', 'image/png')]);
    expect(form.get(ASSET_UPLOAD_DURATIONS_FIELD)).toBeNull();
    expect(form.getAll('files')).toHaveLength(1);
  });
});
