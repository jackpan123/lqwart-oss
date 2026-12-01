/**
 * LQW-159:R2 uploadFile 带 UNSIGNED-PAYLOAD 头(否则 aws4fetch 会
 * clone().arrayBuffer() 复制整个请求体),Blob body 原样透传、不被读成
 * ArrayBuffer;StorageManager 对不收 Blob 的 provider 先把 Blob 读成字节。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  R2Provider,
  StorageManager,
  type StorageBlobUploadOptions,
  type StorageProvider,
  type StorageUploadOptions,
} from '@/extensions/storage';

function makeProvider() {
  return new R2Provider({
    accountId: 'acct',
    accessKeyId: 'AKIA_TEST',
    secretAccessKey: 'secret',
    bucket: 'bucket',
    publicDomain: 'https://media.example.com',
  });
}

function stubFetch() {
  const calls: Request[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(input instanceof Request ? input : new Request(input, init));
      return new Response(null, { status: 200 });
    }
  );
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('R2Provider.uploadFile', () => {
  it('Blob body:带 UNSIGNED-PAYLOAD、Content-Length=blob.size、不调 arrayBuffer', async () => {
    const calls = stubFetch();
    const bytes = new Uint8Array(200_000).fill(7);
    const blob = new Blob([bytes], { type: 'video/mp4' });
    const arrayBufferSpy = vi.spyOn(blob, 'arrayBuffer');

    const result = await makeProvider().uploadFile({
      body: blob,
      key: 'media/abc.mp4',
      contentType: 'video/mp4',
    });

    expect(result.success).toBe(true);
    expect(result.url).toBe('https://media.example.com/uploads/media/abc.mp4');
    expect(arrayBufferSpy).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    const req = calls[0];
    expect(req.method).toBe('PUT');
    expect(req.url).toBe(
      'https://acct.r2.cloudflarestorage.com/bucket/uploads/media/abc.mp4'
    );
    expect(req.headers.get('x-amz-content-sha256')).toBe('UNSIGNED-PAYLOAD');
    expect(req.headers.get('content-length')).toBe('200000');
    expect(req.headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 /);
    // 字节原样到达
    expect(new Uint8Array(await req.arrayBuffer())).toEqual(bytes);
  });

  it('Uint8Array / Buffer body 照旧可用,同样带 UNSIGNED-PAYLOAD', async () => {
    const calls = stubFetch();
    const provider = makeProvider();
    await provider.uploadFile({
      body: new Uint8Array([1, 2, 3]),
      key: 'a.png',
    });
    await provider.uploadFile({ body: Buffer.from([4, 5]), key: 'b.png' });

    expect(calls).toHaveLength(2);
    expect(calls[0].headers.get('x-amz-content-sha256')).toBe(
      'UNSIGNED-PAYLOAD'
    );
    expect(calls[0].headers.get('content-length')).toBe('3');
    expect(new Uint8Array(await calls[0].arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3])
    );
    expect(calls[1].headers.get('content-length')).toBe('2');
    expect(new Uint8Array(await calls[1].arrayBuffer())).toEqual(
      new Uint8Array([4, 5])
    );
  });
});

describe('StorageManager.uploadFile', () => {
  it('R2(acceptsBlobBody)收到的是原 Blob', async () => {
    stubFetch();
    const provider = makeProvider();
    const spy = vi.spyOn(provider, 'uploadFile');
    const manager = new StorageManager();
    manager.addProvider(provider, true);
    const blob = new Blob([new Uint8Array([9, 9])]);

    await manager.uploadFile({ body: blob, key: 'x.mp4' });

    expect(spy.mock.calls[0][0].body).toBe(blob);
  });

  it('不收 Blob 的 provider 拿到的是 Uint8Array', async () => {
    const seen: (StorageUploadOptions | StorageBlobUploadOptions)[] = [];
    const legacy: StorageProvider = {
      name: 'legacy',
      uploadFile: async (options) => {
        seen.push(options);
        return { success: true, provider: 'legacy' };
      },
      downloadAndUpload: async () => ({ success: false, provider: 'legacy' }),
    };
    const manager = new StorageManager();
    manager.addProvider(legacy, true);

    await manager.uploadFile({
      body: new Blob([new Uint8Array([1, 2, 3])]),
      key: 'x.mp4',
    });

    expect(seen[0].body).toBeInstanceOf(Uint8Array);
    expect(Array.from(seen[0].body as Uint8Array)).toEqual([1, 2, 3]);
  });
});
