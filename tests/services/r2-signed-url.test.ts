/**
 * MediaStore.signedUrl —— 产物读面的签名行为。
 *
 * 这条链路在生产上无法轻易复验(签错只表现为浏览器里一个 403 的 <video>),
 * 所以把 SigV4 query 签名的**结构不变量**钉在单测里:
 *   ① 签名参数齐备(Algorithm/Credential/Date/Expires/SignedHeaders/Signature)
 *   ② X-Amz-Expires 是调用方给的值 —— 它必须在签名前入 query,签完再追加
 *      会让签名失效(403),这是最容易写错的一处
 *   ③ 凭据不出现在 URL 的 secret 部分(只有 accessKeyId 进 Credential,
 *      secretAccessKey 永不出现)
 */
import { describe, expect, it } from 'vitest';

import { createFsMediaStore } from '../../services/shared/r2-fs';
import { r2StoreFromEnv } from '../../services/shared/r2';

const ENV = {
  R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
  R2_ACCESS_KEY_ID: 'AKIAEXAMPLE0000',
  R2_SECRET_ACCESS_KEY: 'secret-must-never-appear-in-url',
  R2_BUCKET: 'media',
} as unknown as NodeJS.ProcessEnv;

describe('r2StoreFromEnv().signedUrl', () => {
  it('产出带完整 SigV4 query 签名的 URL', async () => {
    const store = r2StoreFromEnv(ENV);
    const url = new URL(await store.signedUrl('gen/job-1/a1/o0.mp4', 600));

    expect(url.origin + url.pathname).toBe(
      'https://acct.r2.cloudflarestorage.com/media/gen/job-1/a1/o0.mp4'
    );
    expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(url.searchParams.get('X-Amz-Credential')).toContain(
      'AKIAEXAMPLE0000'
    );
    expect(url.searchParams.get('X-Amz-Date')).toMatch(/^\d{8}T\d{6}Z$/);
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBeTruthy();
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('X-Amz-Expires 取调用方给的 ttl', async () => {
    const store = r2StoreFromEnv(ENV);
    const url = new URL(await store.signedUrl('gen/job-1/a1/o0.mp4', 900));
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
  });

  it('ttl 变化会改变签名（证明 Expires 确实参与了签名计算）', async () => {
    // 若 Expires 是签完才追加的,两次签名会相同 —— 而线上表现为 403。
    const store = r2StoreFromEnv(ENV);
    const a = new URL(await store.signedUrl('gen/job-1/a1/o0.mp4', 600));
    const b = new URL(await store.signedUrl('gen/job-1/a1/o0.mp4', 900));
    // 同秒内 X-Amz-Date 相同时，签名差异只可能来自 Expires。
    if (a.searchParams.get('X-Amz-Date') === b.searchParams.get('X-Amz-Date')) {
      expect(a.searchParams.get('X-Amz-Signature')).not.toBe(
        b.searchParams.get('X-Amz-Signature')
      );
    }
  });

  it('secretAccessKey 绝不出现在 URL 里', async () => {
    const store = r2StoreFromEnv(ENV);
    const url = await store.signedUrl('gen/job-1/a1/o0.mp4', 600);
    expect(url).not.toContain('secret-must-never-appear-in-url');
  });

  it('R2 env 缺失时构造即抛（不静默产出无效 URL）', () => {
    expect(() => r2StoreFromEnv({} as NodeJS.ProcessEnv)).toThrow(
      /R2 media store not configured/
    );
  });
});

describe('createFsMediaStore().signedUrl', () => {
  it('返回 file:// 定位，不伪造 http URL', async () => {
    const store = createFsMediaStore('/tmp/media-root');
    const url = await store.signedUrl('gen/job-1/a1/o0.png', 600);
    expect(url).toBe('file:///tmp/media-root/gen/job-1/a1/o0.png');
  });

  it('越界 key 与 put/head 同门拒绝', async () => {
    const store = createFsMediaStore('/tmp/media-root');
    await expect(store.signedUrl('../../etc/passwd', 600)).rejects.toThrow(
      /unsafe key/
    );
  });
});
