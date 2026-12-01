import { SnowflakeIdv1 } from 'simple-flakeid';
import { v4 as uuidv4 } from 'uuid';

export function getUuid(): string {
  return uuidv4();
}

/* ------------------------------------------------------------------ */
/* MD5 (RFC 1321), dependency-free so it runs on Workers, Node and in */
/* the browser. Used for content fingerprints, not for security.      */
/* ------------------------------------------------------------------ */

const SHIFTS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const SINES = Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0
);

function bytesOf(input: string | ArrayBuffer | Uint8Array): Uint8Array {
  if (typeof input === 'string') return new TextEncoder().encode(input);
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

export function md5(input: string | ArrayBuffer | Uint8Array): string {
  const bytes = bytesOf(input);
  const blocks = Math.floor((bytes.length + 8) / 64) + 1;
  const buffer = new Uint8Array(blocks * 64);
  buffer.set(bytes);
  buffer[bytes.length] = 0x80;
  const view = new DataView(buffer.buffer);
  const bits = bytes.length * 8;
  view.setUint32(buffer.length - 8, bits >>> 0, true);
  view.setUint32(buffer.length - 4, Math.floor(bits / 0x100000000), true);

  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let offset = 0; offset < buffer.length; offset += 64) {
    let [a, b, c, d] = state;
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      let mix: number;
      let word: number;
      if (round === 0) {
        mix = (b & c) | (~b & d);
        word = i;
      } else if (round === 1) {
        mix = (d & b) | (~d & c);
        word = (5 * i + 1) % 16;
      } else if (round === 2) {
        mix = b ^ c ^ d;
        word = (3 * i + 5) % 16;
      } else {
        mix = c ^ (b | ~d);
        word = (7 * i) % 16;
      }
      const sum = (a + mix + SINES[i] + view.getUint32(offset + word * 4, true)) >>> 0;
      const shift = SHIFTS[round * 4 + (i % 4)];
      [a, d, c] = [d, c, b];
      b = (b + ((sum << shift) | (sum >>> (32 - shift)))) >>> 0;
    }
    state[0] = (state[0] + a) >>> 0;
    state[1] = (state[1] + b) >>> 0;
    state[2] = (state[2] + c) >>> 0;
    state[3] = (state[3] + d) >>> 0;
  }
  let hex = '';
  for (const word of state) {
    for (let byte = 0; byte < 4; byte++) {
      hex += ((word >>> (byte * 8)) & 0xff).toString(16).padStart(2, '0');
    }
  }
  return hex;
}

const ALPHANUMERIC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Random alphanumeric string of the given length. */
export function getNonceStr(length: number): string {
  const random = new Uint32Array(length);
  crypto.getRandomValues(random);
  return Array.from(random, (n) => ALPHANUMERIC[n % ALPHANUMERIC.length]).join('');
}

/** Time-ordered numeric id (snowflake) with a two-digit random suffix. */
export function getSnowId(): string {
  const generator = new SnowflakeIdv1({ workerId: Math.floor(Math.random() * 1024) });
  const suffix = String(Math.floor(Math.random() * 100)).padStart(2, '0');
  return `${generator.NextId()}${suffix}`;
}
