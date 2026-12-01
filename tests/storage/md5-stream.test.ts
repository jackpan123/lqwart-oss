/**
 * 变了,桶里已存的对象就再也命中不了去重。
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { md5 } from '@/shared/lib/hash';
import { md5OfBlob } from '@/shared/lib/md5-stream';

function bytesOf(length: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  out.set(randomBytes(length));
  return out;
}

describe('md5OfBlob', () => {
  it('empty input gives the standard MD5 digest, same as md5()', async () => {
    const empty = new Uint8Array(0);
    const got = await md5OfBlob(new Blob([empty]));
    expect(got).toBe(md5(empty));
    // 锁住绝对值:哪天有人把任一边「修」成标准 MD5,这里先红。
    expect(got).toBe('d41d8cd98f00b204e9800998ecf8427e');
  });

  it.each([1, 3, 55, 56, 57, 63, 64, 65, 127, 128, 1000])(
    '%i 字节边界与 md5() 逐字相同',
    async (length) => {
      const data = bytesOf(length);
      expect(await md5OfBlob(new Blob([data]))).toBe(md5(data));
    }
  );

  it('1MB 随机与 md5() 逐字相同', async () => {
    const data = bytesOf(1024 * 1024);
    expect(await md5OfBlob(new Blob([data]))).toBe(md5(data));
  });

  it('File(多段拼成、type=video/mp4)与 md5() 逐字相同', async () => {
    const parts = [bytesOf(70_000), bytesOf(3), bytesOf(65_536)];
    const whole = new Uint8Array(70_000 + 3 + 65_536);
    whole.set(parts[0], 0);
    whole.set(parts[1], 70_000);
    whole.set(parts[2], 70_003);
    const file = new File(parts, 'probe.mp4', { type: 'video/mp4' });
    expect(await md5OfBlob(file)).toBe(md5(whole));
  });

  it('块边界跨 stream 分块:逐字节切块喂进来结果不变', async () => {
    const data = bytesOf(300);
    const chunks = Array.from(data, (byte) => new Uint8Array([byte]));
    expect(await md5OfBlob(new Blob(chunks))).toBe(md5(data));
  });

  it('"abc" 与 md5("abc") 相同', async () => {
    expect(await md5OfBlob(new Blob(['abc']))).toBe(md5('abc'));
  });
});
