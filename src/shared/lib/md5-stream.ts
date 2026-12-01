/**
 * md5OfBlob: streaming MD5 for upload routes. Content-addressed keys
 * (`media/{md5}.{ext}`) must match `md5()` in hash.ts, which is standard MD5.
 *
 * The whole-buffer `md5()` holds every byte in memory; for large videos that
 * multiplies peak memory several times over and can exhaust a 128 MB Worker
 * isolate. This version feeds `blob.stream()` through 64-byte blocks and keeps
 * a single block buffer.
 *
 * Server-only so client bundles never pull it in.
 */
import 'server-only';

const K = [
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a,
  0xa8304613, 0xfd469501, 0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be,
  0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821, 0xf61e2562, 0xc040b340,
  0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8,
  0x676f02d9, 0x8d2a4c8a, 0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
  0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70, 0x289b7ec6, 0xeaa127fa,
  0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92,
  0xffeff47d, 0x85845dd1, 0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1,
  0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
];
const S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5,
  9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11,
  16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15,
  21,
];

/** Message word used by step i. */
function wordIndex(i: number): number {
  if (i < 16) return i;
  if (i < 32) return (5 * i + 1) % 16;
  if (i < 48) return (3 * i + 5) % 16;
  return (7 * i) % 16;
}
const G = Array.from({ length: 64 }, (_, i) => wordIndex(i));

class StreamingMd5 {
  private a = 0x67452301;
  private b = 0xefcdab89;
  private c = 0x98badcfe;
  private d = 0x10325476;
  private readonly block = new Uint8Array(64);
  private readonly words = new Uint32Array(16);
  private buffered = 0;
  private length = 0;

  update(chunk: Uint8Array) {
    this.length += chunk.length;
    let offset = 0;
    if (this.buffered > 0) {
      const take = Math.min(64 - this.buffered, chunk.length);
      this.block.set(chunk.subarray(0, take), this.buffered);
      this.buffered += take;
      offset = take;
      if (this.buffered < 64) return;
      this.compress(this.block, 0);
      this.buffered = 0;
    }
    for (; offset + 64 <= chunk.length; offset += 64) {
      this.compress(chunk, offset);
    }
    if (offset < chunk.length) {
      this.block.set(chunk.subarray(offset), 0);
      this.buffered = chunk.length - offset;
    }
  }

  digest(): string {
    const bitLen = this.length * 8;
    const tail = new Uint8Array(this.buffered < 56 ? 64 : 128);
    tail.set(this.block.subarray(0, this.buffered), 0);
    tail[this.buffered] = 0x80;
    // 64-bit little-endian message length in bits.
    const low = bitLen >>> 0;
    const high = Math.floor(bitLen / 0x100000000) >>> 0;
    const at = tail.length - 8;
    for (let k = 0; k < 4; k += 1) {
      tail[at + k] = (low >>> (8 * k)) & 0xff;
      tail[at + 4 + k] = (high >>> (8 * k)) & 0xff;
    }
    for (let offset = 0; offset < tail.length; offset += 64) {
      this.compress(tail, offset);
    }
    return [this.a, this.b, this.c, this.d].map(toHexLe).join('');
  }

  private compress(bytes: Uint8Array, offset: number) {
    const w = this.words;
    for (let j = 0; j < 16; j += 1) {
      const p = offset + j * 4;
      w[j] =
        bytes[p] |
        (bytes[p + 1] << 8) |
        (bytes[p + 2] << 16) |
        (bytes[p + 3] << 24);
    }
    let a = this.a;
    let b = this.b;
    let c = this.c;
    let d = this.d;
    for (let i = 0; i < 64; i += 1) {
      let f: number;
      if (i < 16) f = (b & c) | (~b & d);
      else if (i < 32) f = (b & d) | (c & ~d);
      else if (i < 48) f = b ^ c ^ d;
      else f = c ^ (b | ~d);
      const sum = (a + f + K[i] + w[G[i]]) >>> 0;
      const s = S[i];
      const rotated = (sum << s) | (sum >>> (32 - s));
      const next = (rotated + b) >>> 0;
      a = d;
      d = c;
      c = b;
      b = next;
    }
    this.a = (this.a + a) >>> 0;
    this.b = (this.b + b) >>> 0;
    this.c = (this.c + c) >>> 0;
    this.d = (this.d + d) >>> 0;
  }
}

function toHexLe(n: number): string {
  const s = (n >>> 0).toString(16).padStart(8, '0');
  return s.slice(6, 8) + s.slice(4, 6) + s.slice(2, 4) + s.slice(0, 2);
}

export async function md5OfBlob(blob: Blob): Promise<string> {
  const hasher = new StreamingMd5();
  const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    hasher.update(value);
  }
  return hasher.digest();
}
