/**
 * SRT / VTT 字幕的格式化与解析(纯函数,零 IO)。
 *
 * 两侧共用:导出(captions?format=srt|vtt 路由)、fal whisper 分支(把 cue
 * 编成 data: URL 落可下载资产)、导入(captions/import 嗅探解析)。
 * 毫秒 ↔ `HH:MM:SS,mmm`(SRT 逗号)/ `HH:MM:SS.mmm`(VTT 句点);
 * 解析侧两种分隔符都收,小时段可缺省(MM:SS.mmm)。
 */
import type { CaptionCue } from './cues';

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

/** ms → `HH:MM:SS,mmm`(SRT)或 `HH:MM:SS.mmm`(VTT);负值按 0 收。 */
export function formatTimestampMs(ms: number, separator = ','): string {
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1_000);
  const millis = total % 1_000;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${separator}${pad(millis, 3)}`;
}

/** `HH:MM:SS,mmm` / `MM:SS.mmm` → ms;认不出回 null。 */
export function parseTimestampMs(raw: string): number | null {
  const match = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})$/.exec(
    raw.trim()
  );
  if (!match) return null;
  const hours = match[1] ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  /* 毫秒段不足三位右补零("1:02.5" = 500ms,不是 5ms)。 */
  const millis = Number(match[4].padEnd(3, '0'));
  if (minutes > 59 || seconds > 59) return null;
  return hours * 3_600_000 + minutes * 60_000 + seconds * 1_000 + millis;
}

/** `1\n00:00:01,000 --> 00:00:02,500\ntext` 逐块,块间空行。 */
export function formatSrt(cues: readonly CaptionCue[]): string {
  return (
    cues
      .map(
        (cue, index) =>
          `${index + 1}\n${formatTimestampMs(cue.startMs)} --> ${formatTimestampMs(cue.endMs)}\n${cue.text}`
      )
      .join('\n\n') + '\n'
  );
}

/** `WEBVTT` 头 + 空行,时间戳句点分隔;无 cue 序号(VTT 不需要)。 */
export function formatVtt(cues: readonly CaptionCue[]): string {
  const body = cues
    .map(
      (cue) =>
        `${formatTimestampMs(cue.startMs, '.')} --> ${formatTimestampMs(cue.endMs, '.')}\n${cue.text}`
    )
    .join('\n\n');
  return `WEBVTT\n\n${body}${body ? '\n' : ''}`;
}

/** 一行 `-->` 时间轴 → [startMs, endMs];行尾允许带 VTT 定位参数(丢弃)。 */
function parseTimingLine(line: string): { startMs: number; endMs: number } | null {
  const parts = line.split('-->');
  if (parts.length !== 2) return null;
  const startMs = parseTimestampMs(parts[0]);
  /* VTT 的 cue setting(position/align…)跟第二个时间戳同行,取首个 token。 */
  const endMs = parseTimestampMs(parts[1].trim().split(/\s+/)[0] ?? '');
  if (startMs === null || endMs === null || endMs <= startMs) return null;
  return { startMs, endMs };
}

/**
 * SRT 解析:块 = 空行分隔;首行是可选的纯数字序号;含 `-->` 的行为时间轴,
 * 其余行是文本(多行原样 `\n` 拼接)。坏块整块跳过(导入侧计入 skipped)。
 */
export function parseSrt(content: string): CaptionCue[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const cues: CaptionCue[] = [];
  for (const block of normalized.split(/\n{2,}/)) {
    const lines = block
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length === 0) continue;
    if (/^\d+$/.test(lines[0])) lines.shift();
    const timingIndex = lines.findIndex((line) => line.includes('-->'));
    if (timingIndex === -1) continue;
    const timing = parseTimingLine(lines[timingIndex]);
    const text = lines.slice(timingIndex + 1).join('\n');
    if (!timing || text.length === 0) continue;
    cues.push({ ...timing, text });
  }
  return cues;
}

/**
 * VTT 解析:`WEBVTT` 头(连同其后的头部注释块)剥掉;NOTE / STYLE / REGION
 * 块跳过;cue 标识行(时间轴行之前、不含 `-->` 的那一行)丢弃。
 */
export function parseVtt(content: string): CaptionCue[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (!lines[0]?.trim().startsWith('WEBVTT')) return [];
  const cues: CaptionCue[] = [];
  /* 头部:第一行 WEBVTT 之后到头一个空行为止都算是头(注释/元数据)。 */
  let cursor = 1;
  while (cursor < lines.length && lines[cursor].trim() !== '') cursor += 1;
  for (const block of lines.slice(cursor).join('\n').split(/\n{2,}/)) {
    const blockLines = block
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (blockLines.length === 0) continue;
    const head = blockLines[0];
    if (
      head.startsWith('NOTE') ||
      head === 'STYLE' ||
      head === 'REGION'
    )
      continue;
    const timingIndex = blockLines.findIndex((line) => line.includes('-->'));
    if (timingIndex === -1) continue;
    const timing = parseTimingLine(blockLines[timingIndex]);
    const text = blockLines.slice(timingIndex + 1).join('\n');
    if (!timing || text.length === 0) continue;
    cues.push({ ...timing, text });
  }
  return cues;
}

/** 导入嗅探:WEBVTT 头 → vtt;含 `-->` 时间轴 → srt;否则 null(拒收)。 */
export function sniffSubtitleFormat(content: string): 'srt' | 'vtt' | null {
  const head = content.replace(/^\uFEFF/, '').trimStart();
  if (head.startsWith('WEBVTT')) return 'vtt';
  if (/\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->/.test(head)) return 'srt';
  return null;
}

/**
 * SRT 文本 → `data:text/plain;base64,…`(fal whisper 分支把词级产物编成
 * 一条可下载资产用;engine 的 fetch 走 undici,认 data: URL)。
 * 同构编码:executor(Node)走 Buffer,Worker/浏览器走 btoa,与 cursor.ts 同款。
 */
export function srtTextToDataUrl(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const base64 =
    typeof Buffer !== 'undefined'
      ? Buffer.from(bytes).toString('base64')
      : (() => {
          let binary = '';
          for (let i = 0; i < bytes.length; i += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          }
          return btoa(binary);
        })();
  return `data:text/plain;base64,${base64}`;
}
