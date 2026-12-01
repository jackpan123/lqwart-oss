/**
 * LQW-159:三条上传路由改成「流式 md5 + File 原样交给 uploadFile」之后,
 * (不再 arrayBuffer 复制一份)。
 */
import { POST as assetsUpload } from '@/app/api/assets/upload/route';
import { POST as uploadImage } from '@/app/api/storage/upload-image/route';
import { POST as uploadMedia } from '@/app/api/storage/upload-media/route';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { md5 } from '@/shared/lib/hash';
import { recordUploadedAsset } from '@/shared/models/media-asset-upload';

const storage = {
  exists: vi.fn(async () => false),
  getPublicUrl: vi.fn(
    ({ key }: { key: string }) => `https://media.test/uploads/${key}`
  ),
  uploadFile: vi.fn(async ({ key }: { key: string; body?: unknown }) => ({
    success: true,
    key,
    uploadPath: 'uploads',
    url: `https://media.test/uploads/${key}`,
    provider: 'r2',
  })),
};

vi.mock('@/shared/services/storage', () => ({
  getStorageService: async () => storage,
}));
vi.mock('@/shared/models/user', () => ({
  getUserInfo: async () => ({ id: 'u1' }),
  getSignUser: async () => ({ id: 'u1' }),
  getActiveOwner: async () => null,
}));
vi.mock('@/shared/models/asset-upload', () => ({
  recordUploads: vi.fn(async () => undefined),
}));
vi.mock('@/shared/models/media-asset-upload', () => ({
  recordUploadedAsset: vi.fn(async () => ({ assetId: 'a1' })),
}));
vi.mock('@/shared/models/media-asset', () => ({
  getLibraryAsset: vi.fn(async () => ({ id: 'a1' })),
}));

/** 直接给路由一个 formData():省得为了超限用例真造 101MB。 */
function requestWith(entries: Record<string, File[]>): Request {
  return {
    formData: async () => ({
      get: (name: string) => entries[name]?.[0] ?? null,
      getAll: (name: string) => entries[name] ?? [],
    }),
  } as unknown as Request;
}

function fileOf(
  bytes: Uint8Array<ArrayBuffer>,
  name: string,
  type: string,
  size?: number
) {
  const file = new File([bytes], name, { type });
  if (size !== undefined) {
    Object.defineProperty(file, 'size', { value: size });
  }
  return file;
}

// 最小合法 PNG 头(IHDR 2×3)
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44,
  0x52, 0, 0, 0, 2, 0, 0, 0, 3, 8, 6, 0, 0, 0, 0, 0, 0, 0,
]);

beforeEach(() => {
  storage.exists.mockClear();
  storage.uploadFile.mockClear();
});

describe('POST /api/storage/upload-media', () => {
  it('超限拒收句不变', async () => {
    const file = fileOf(
      new Uint8Array(4),
      'big.mp4',
      'video/mp4',
      101 * 1024 * 1024
    );
    const res = await uploadMedia(requestWith({ file: [file] }));
    const json = await res.json();
    expect(json.code).toBe(-1);
    expect(json.message).toBe(
      'File is too large (101 MB). The limit is 60 MB.'
    );
    expect(storage.uploadFile).not.toHaveBeenCalled();
  });

  it('类型不符拒收句不变', async () => {
    const file = fileOf(new Uint8Array(4), 'x.exe', 'application/x-msdownload');
    const json = await (
      await uploadMedia(requestWith({ file: [file] }))
    ).json();
    expect(json.message).toBe(
      'Unsupported media type: application/x-msdownload'
    );
  });

  it('key 与旧 md5() 相同,body 是原 File', async () => {
    const bytes = new Uint8Array(200_003).map((_, i) => (i * 31) & 0xff);
    const file = fileOf(bytes, 'a.mp4', 'video/mp4');
    const arrayBufferSpy = vi.spyOn(file, 'arrayBuffer');
    const json = await (
      await uploadMedia(requestWith({ file: [file] }))
    ).json();
    expect(json.code).toBe(0);
    expect(json.data.key).toBe(`media/${md5(bytes)}.mp4`);
    expect(json.data.deduped).toBe(false);
    expect(storage.uploadFile.mock.calls[0][0].body).toBe(file);
    expect(arrayBufferSpy).not.toHaveBeenCalled();
  });

  it('已存在则 deduped=true、不上传', async () => {
    storage.exists.mockResolvedValueOnce(true);
    const bytes = new Uint8Array([1, 2, 3]);
    const json = await (
      await uploadMedia(
        requestWith({ file: [fileOf(bytes, 'a.mp4', 'video/mp4')] })
      )
    ).json();
    expect(json.data.deduped).toBe(true);
    expect(json.data.key).toBe(`media/${md5(bytes)}.mp4`);
    expect(storage.uploadFile).not.toHaveBeenCalled();
  });
});

describe('POST /api/storage/upload-image', () => {
  it('非图片拒收句不变', async () => {
    const file = fileOf(new Uint8Array(4), 'a.mp4', 'video/mp4');
    const json = await (
      await uploadImage(requestWith({ files: [file] }))
    ).json();
    expect(json.message).toBe('a.mp4 is not a supported image type');
  });

  it('key 与旧 md5() 相同,body 是原 File', async () => {
    const file = fileOf(PNG, 'a.png', 'image/png');
    const json = await (
      await uploadImage(requestWith({ files: [file] }))
    ).json();
    expect(json.data.results[0].key).toBe(`${md5(PNG)}.png`);
    expect(storage.uploadFile.mock.calls[0][0].body).toBe(file);
  });
});

describe('POST /api/assets/upload', () => {
  it('类型不符 / 超限 → skipped 原因不变', async () => {
    const bad = fileOf(new Uint8Array(4), 'x.txt', 'text/plain');
    const bigImage = fileOf(PNG, 'big.png', 'image/png', 26 * 1024 * 1024);
    const bigVideo = fileOf(
      new Uint8Array(4),
      'big.mp4',
      'video/mp4',
      101 * 1024 * 1024
    );
    const json = await (
      await assetsUpload(requestWith({ files: [bad, bigImage, bigVideo] }))
    ).json();
    expect(json.data.skipped).toEqual([
      { name: 'x.txt', reason: 'invalid_type' },
      { name: 'big.png', reason: 'too_large' },
      { name: 'big.mp4', reason: 'too_large' },
    ]);
    expect(storage.uploadFile).not.toHaveBeenCalled();
  });

  it('图片:只读文件头嗅探宽高,key 与旧 md5() 相同,body 是原 File', async () => {
    const file = fileOf(PNG, 'a.png', 'image/png');
    const json = await (
      await assetsUpload(requestWith({ files: [file] }))
    ).json();
    expect(json.data.skipped).toEqual([]);
    expect(storage.uploadFile.mock.calls[0][0]).toMatchObject({
      key: `library/u1/${md5(PNG)}.png`,
      body: file,
    });
    expect(vi.mocked(recordUploadedAsset).mock.calls.at(-1)?.[0]).toMatchObject(
      {
        width: 2,
        height: 3,
        bytes: PNG.length,
      }
    );
  });

  it('字节不是 png → unreadable', async () => {
    const file = fileOf(new Uint8Array(100), 'fake.png', 'image/png');
    const json = await (
      await assetsUpload(requestWith({ files: [file] }))
    ).json();
    expect(json.data.skipped).toEqual([
      { name: 'fake.png', reason: 'unreadable' },
    ]);
  });
});
