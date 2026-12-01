import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';

export type VideoAudioState = 'present' | 'absent' | 'unknown';

function boxAt(bytes: Uint8Array, offset: number) {
  if (offset + 8 > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let size = view.getUint32(offset);
  let header = 8;
  if (size === 1) {
    if (offset + 16 > bytes.length) return null;
    size = Number(view.getBigUint64(offset + 8));
    header = 16;
  }
  if (!Number.isSafeInteger(size) || size < header) return null;
  return {
    size,
    header,
    type: String.fromCharCode(...bytes.subarray(offset + 4, offset + 8)),
  };
}

/** Inspect complete ISO BMFF metadata, never infer audio from media duration. */
export function inspectMp4Audio(moov: Uint8Array): VideoAudioState {
  const handlers: string[] = [];
  const walk = (from: number, to: number, depth: number): boolean => {
    if (depth > 4) return false;
    for (let offset = from; offset < to; ) {
      const box = boxAt(moov, offset);
      if (!box || offset + box.size > to) return false;
      if (['moov', 'trak', 'mdia'].includes(box.type)) {
        if (!walk(offset + box.header, offset + box.size, depth + 1))
          return false;
      } else if (box.type === 'hdlr' && depth === 3) {
        if (box.size < box.header + 12) return false;
        handlers.push(
          String.fromCharCode(
            ...moov.subarray(offset + box.header + 8, offset + box.header + 12)
          )
        );
      }
      offset += box.size;
    }
    return true;
  };
  if (!walk(0, moov.length, 0) || !handlers.includes('vide')) return 'unknown';
  return handlers.includes('soun') ? 'present' : 'absent';
}

async function readPrefix(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing media body');
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (length < limit) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value.subarray(0, limit - length);
      chunks.push(chunk);
      length += chunk.length;
    }
  } finally {
    await reader.cancel();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** Range-read MP4/MOV headers, skipping mdat. Fail closed on unsupported media. */
export async function probeVideoAudioTrack(
  url: string
): Promise<VideoAudioState> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const range = async (start: number, length: number) => {
      const response = await fetch(corsSafeUrl(url), {
        headers: { Range: `bytes=${start}-${start + length - 1}` },
        signal: controller.signal,
      });
      if (!response.ok || (start > 0 && response.status !== 206))
        throw new Error('Media range unavailable');
      const contentRange = response.headers.get('content-range');
      if (contentRange && !contentRange.startsWith(`bytes ${start}-`))
        throw new Error('Unexpected media range');
      return readPrefix(response, length);
    };
    let base = 0;
    let bytes = await range(0, 65536);
    if (boxAt(bytes, 0)?.type !== 'ftyp') return 'unknown';
    let cursor = 0;
    for (let count = 0; count < 64; count++) {
      if (cursor - base + 16 > bytes.length) {
        base = cursor;
        bytes = await range(base, 65536);
      }
      const box = boxAt(bytes, cursor - base);
      if (!box) return 'unknown';
      if (box.type === 'moov') {
        if (box.size > 4 * 1024 * 1024) return 'unknown';
        const moov =
          cursor - base + box.size <= bytes.length
            ? bytes.subarray(cursor - base, cursor - base + box.size)
            : await range(cursor, box.size);
        return inspectMp4Audio(moov);
      }
      cursor += box.size;
      if (!Number.isSafeInteger(cursor)) return 'unknown';
    }
    return 'unknown';
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(timeout);
  }
}
