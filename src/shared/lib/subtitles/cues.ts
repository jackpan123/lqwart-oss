/**
 * 词级转写 → 字幕 cue 的分组与 clip 偏移(纯函数,零 IO)。
 *
 * 词级输入来自 fal-ai/whisper(chunk_level='word'),毫秒已归一化;
 *   - 单 cue 字符上限:拉丁 ≤42,CJK ≤14(竖屏短剧一屏放得下的一行);
 *   - 单 cue 时长 ≤3.5s,落成后 ≥800ms(短于 800ms 观众读不完,向后补足,
 *     但不压过下一条 cue 的起点);
 *   - 断句:强标点(. ! ? … 。!?)收尾必断;词间停顿 >500ms 也断。
 *
 * clip 偏移(readDirectorTranscript 的纯函数半边):转写覆盖**整段源媒体**,
 * cue 先要裁进 clip 的源窗口 [sourceInMs, sourceOutMs](窗外的一整条都不要),
 * 再平移到时间轴:cueStart = clip.timelineStartMs + (wordStart − sourceInMs)。
 * 字幕时间按 clip.speed 缩放,并夹回剪辑边界,不提前出现或泄到下一镜。
 */

/** 归一化后的一个词(毫秒,闭区间语义:start 含、end 含)。 */
export interface TranscriptWord {
  startMs: number;
  endMs: number;
  text: string;
}

/** 一条字幕 cue(时间轴毫秒)。 */
export interface CaptionCue {
  startMs: number;
  endMs: number;
  text: string;
}

/** cue 分组参数(缺省即头注那组数)。 */
export interface CueGroupingOptions {
  /** 拉丁 cue 字符上限。 */
  latinMaxChars: number;
  /** CJK cue 字符上限。 */
  cjkMaxChars: number;
  /** 单 cue 最长时长 ms。 */
  maxDurationMs: number;
  /** 单 cue 最短时长 ms(向后补足,不压下一条)。 */
  minDurationMs: number;
  /** 词间停顿超过它就断句。 */
  pauseBreakMs: number;
}

export const DEFAULT_CUE_GROUPING: CueGroupingOptions = {
  latinMaxChars: 42,
  cjkMaxChars: 14,
  maxDurationMs: 3_500,
  minDurationMs: 800,
  pauseBreakMs: 500,
};

const CJK_RE = /[㐀-䶿一-鿿豈-﫿ぁ-ゟァ-ヿ가-힣]/;

export function isCjkText(text: string): boolean {
  return CJK_RE.test(text);
}

/** 强/弱断句标点(词尾匹配)。 */
const STRONG_BREAK_RE = /[.!?…。!?]$/;
const WEAK_BREAK_RE = /[,;:,;:]$/;

/**
 * 清洗 + 排序词级数组:剥空白、丢空词与倒错时间戳(end ≤ start 是供应商
 * 偶发的坏词,留着会把 cue 时长算成负数)。
 */
export function normalizeWords(
  words: readonly TranscriptWord[]
): TranscriptWord[] {
  return words
    .map((word) => ({
      startMs: Math.max(0, Math.round(word.startMs)),
      endMs: Math.max(0, Math.round(word.endMs)),
      text: word.text.trim(),
    }))
    .filter((word) => word.text.length > 0 && word.endMs > word.startMs)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
}

/** 拼接一个词到已有文本:CJK 之间不加空格,其余补一个半角空格。 */
function appendWord(text: string, word: string): string {
  if (text.length === 0) return word;
  const tail = text[text.length - 1];
  const head = word[0];
  if (isCjkText(tail) || isCjkText(head)) return text + word;
  return `${text} ${word}`;
}

/**
 * 词级 → cue 分组(规则见头注)。输入先过 normalizeWords。
 *
 * 最短时长在最后统一补足:先把所有 cue 的起点钉死,再逐条把 endMs 撑到
 * startMs + minDurationMs,但不越过下一条的起点(避免 cue 互相覆盖)。
 */
export function cuesFromWords(
  words: readonly TranscriptWord[],
  opts: Partial<CueGroupingOptions> = {}
): CaptionCue[] {
  const grouping = { ...DEFAULT_CUE_GROUPING, ...opts };
  const clean = normalizeWords(words);
  const cues: CaptionCue[] = [];

  let current: CaptionCue | null = null;
  const close = () => {
    if (current && current.text.length > 0 && current.endMs > current.startMs) {
      cues.push(current);
    }
    current = null;
  };

  for (const word of clean) {
    if (!current) {
      current = { startMs: word.startMs, endMs: word.endMs, text: word.text };
      continue;
    }
    const candidate = appendWord(current.text, word.text);
    const charCap = isCjkText(candidate)
      ? grouping.cjkMaxChars
      : grouping.latinMaxChars;
    const paused = word.startMs - current.endMs > grouping.pauseBreakMs;
    const tooLong = candidate.length > charCap;
    const tooSlow = word.endMs - current.startMs > grouping.maxDurationMs;
    const sentenceEnd = STRONG_BREAK_RE.test(current.text);
    /* 弱标点只在 cue 已经够长(≥ 一半字符预算)时才断,免得一句短话被
       逗号劈成两条一闪而过的 cue。 */
    const clauseEnd =
      WEAK_BREAK_RE.test(current.text) && current.text.length >= charCap / 2;
    if (paused || tooLong || tooSlow || sentenceEnd || clauseEnd) {
      close();
      current = { startMs: word.startMs, endMs: word.endMs, text: word.text };
      continue;
    }
    current.text = candidate;
    current.endMs = word.endMs;
  }
  close();

  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    const next = cues[i + 1];
    const floor = cue.startMs + grouping.minDurationMs;
    const extended = Math.max(cue.endMs, floor);
    cue.endMs = next ? Math.min(extended, next.startMs) : extended;
  }
  return cues;
}

/** readDirectorTranscript 的 clip 窗口(与 DirectorClip 同名的那几个字段)。 */
export interface ClipTimeWindow {
  timelineStartMs: number;
  sourceInMs?: number | null;
  sourceOutMs?: number | null;
  speed?: number | null;
  durationMs?: number | null;
}

/**
 * 整段源媒体的词级转写 → 这条 clip 时间轴上的 cue。
 *
 * 先裁进源窗口 [sourceInMs ?? 0, sourceOutMs ?? sourceInMs + durationMs ?? ∞)
 * (词与窗口相交即保留),分组后平移:timelineStartMs + (sourceMs − sourceInMs)。
 * 窗口用词判、不用 cue 判 —— 一条跨窗界的 cue 要么被整条丢掉(词判能留下
 * 窗内的那一半),要么把窗外的词带进字幕,两个都是错的。
 */
export function cuesForClip(
  words: readonly TranscriptWord[],
  clip: ClipTimeWindow,
  opts: Partial<CueGroupingOptions> = {}
): CaptionCue[] {
  const speed =
    clip.speed && Number.isFinite(clip.speed) && clip.speed > 0
      ? clip.speed
      : 1;
  const inMs = clip.sourceInMs ?? 0;
  const outMs =
    clip.sourceOutMs ??
    (clip.durationMs != null
      ? inMs + clip.durationMs * speed
      : Number.POSITIVE_INFINITY);
  const visible = words.filter(
    (word) => word.endMs > inMs && word.startMs < outMs
  );
  return cuesFromWords(visible, opts)
    .map((cue) => ({
      startMs: Math.round(
        clip.timelineStartMs + Math.max(0, cue.startMs - inMs) / speed
      ),
      endMs: Math.round(
        clip.timelineStartMs + (Math.min(outMs, cue.endMs) - inMs) / speed
      ),
      text: cue.text,
    }))
    .filter((cue) => cue.endMs > cue.startMs);
}
