'use client';

/**
 * Create Music 的**表单面板** —— 从 `music-workbench.tsx` 左栏原样抽出来的那张表
 * (2026-09-02 批⑩,抽法照 image-suite/creation-form-panel.tsx)。两个宿主:
 *
 * - `MusicWorkbench`(mode 'workbench'):`/suite/create-music[/{model}]` 的左栏。
 *   头部是 WorkbenchHeader(返回钮 + h1)、底下挂域 dock,浮层 portal 回右栏的
 *   `useAudioGeneration(...).submit`(幂等键 / 未登录跳登录 / 失败格重试全在那只
 *   hook 里,不动)。
 * - Ori 聊天列的 Change settings 盖层(mode 'chat'):顶栏换成 h2 + ✕,不渲染返回
 *   钮 / dock,浮层盖在面板自身;`initialInput`(= 这一面的提交体)反向水合进
 *   字段,点 Generate 把同形提交体交给宿主走 PATCH + confirm。
 *
 * 两种模式下面板自己**都不打提交总线**:提交体拼好就交给 `onSubmit`,POST 归宿主。
 * 参考图直传 R2(`/api/storage/upload-image`)仍是表单内交互,留在面板里。
 *
 * ## 这一面的规格(从工作台头注搬过来,仍然有效)
 *
 * 对位:h56 头 → Quick Clip / Full Song 双 tab → Prompt 卡(视觉参考条 + 文本域 +
 * 工具条)→ 风格胶囊行 → Instrumental 开关行 → Song Control(Optional)三行 →
 * 粘底 Generate ✦25。
 *
 * `lyria-3` 只活在 URL 段上(data.ts 里 create-music 这条也没有 modelLabel)——
 *
 * ## 「一面两模型」
 *
 *   Quick Clip 30s   → `audio.music`       → `fal-ai/lyria3`(固定 30 秒)
 *   Full Song ~3min  → `audio.music_long`  → `cassetteai/music-generator`(10–180s)
 *
 * 两档各自是一条独立的 canonical_model + 价 + 路由(迁移 0035 / 0036),因为
 * **一条 capability 只能挂一条可选路由**。切 tab 时 `activeModel` 变,面板通过
 * `onModeChange` 回报宿主,工作台据此把 `useAudioGeneration` 指到那一档的模型
 * (hook 每次渲染都收到新的 modelSlug,不需要拆两个 hook)。
 *
 * 两档**各自独立地**可能缺席:缺的那一档自己灰掉那颗 tab,另一档照常可用 ——
 * 而不是整面写「no model is live」。
 *
 * 面上的价签来自 **model_price 投影**(`activeModel.credits`),不是 data.ts 那一
 *
 * ## 规格没覆盖、这里只能推断的地方(改之前先读)
 *
 * 1. Song Control 有几行**随档位变**:Quick Clip 三行(BPM / Intensity / Key),
 *    `x && <Duration…>`,其中 `x = model === 'lyria-3-pro-preview'`(= Full Song
 *    那颗 tab)。(未登录 SSR 拿到的恒是 Quick 档,只 curl 一次会再栽一遍同一个坑。)
 *                 `Math.round((min+max)/2)`;读数 `≥60 → m:ss`、`<60 → Ns`
 *      BPM        滑杆 40–300,默认 120,两端 `Slow` ↔ `Fast`
 *      Intensity  滑杆 1–10,默认 5,两端 `Calm` ↔ `Intense`
 *      Key        钢琴键选择器,关掉落 `C`(**不带调式**)
 *    读数与 `Auto` 两个字**互斥**:有值只显示值,没值才显示 `Auto`。
 *    在前、5 个升音在后,不是半音阶 C C# D D#…。
 *    上限,64px 那条粉色号召层与 voice-clone 的投放区都恰好断在同一层。这里按语义补。
 */
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactElement,
  type Ref,
} from 'react';
import { X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

import { creationFormId } from '@/config/tools/form-id';
import { ReferenceField } from '@/shared/blocks/image-suite/fields';
import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';
import {
  ReferencePickerPanel,
  type ReferencePickerTab,
} from '@/shared/blocks/image-suite/reference-picker-panel';
import { SuiteDock } from '@/shared/blocks/image-suite/suite-dock';
import {
  MaximizeIcon,
  TrashBoldIcon,
} from '@/shared/blocks/image-suite/suite-icons';
import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';
import {
  useFormDraftPublisher,
  type StudioFormDraft,
} from '@/shared/blocks/studio/use-form-draft-publisher';

import {
  AUDIO_SUITE_ROUTE,
  type AudioToolConfig,
  type AudioToolSlug,
} from './data';
import {
  GenerateBar,
  InfoHoverTip,
  ModelRow,
  pickChipBatch,
  PromptExpandDialog,
  SectionCard,
  Switch,
  TemplateChips,
  WorkbenchHeader,
} from './fields';
import { AiVoiceNoteIcon, AudioBarsIcon } from './icons';
import type { AudioToolModel } from './tool-model';

/* ------------------------------------------------------------------ *
 * 本面自用的皮肤常量
 *
 * fields.tsx 里有同源的两条(GHOST_BUTTON / RANGE_CLASS)但没导出,而这一面用不上
 * 那边的组合:滑杆长在「Auto 行」里(右端是开关不是读数),塞不进 SliderRow 的头。
 * 复制这几行比给基础件加第三种 variant 便宜,也不会波及另外 4 个面。
 *
 * ⚠️ `<button>` / `<input>` 上的 bg/border 一律带 `!` —— global.css 的裸元素
 * @apply 未分层,优先级压过 Tailwind 工具类。写在 <div> 上则不用。
 * ------------------------------------------------------------------ */

const GHOST_BUTTON =
  'flex items-center justify-center !bg-transparent !border-0 transition-colors ' +
  'hover:!bg-[rgba(221,234,248,0.08)] active:!bg-[rgba(211,237,248,0.11)] ' +
  'disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none';

const RANGE_CLASS =
  'h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none !border-0 ' +
  '[&::-moz-range-thumb]:size-[18px] [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-[#d6e1ff]/[0.12] [&::-moz-range-thumb]:bg-white ' +
  '[&::-webkit-slider-thumb]:size-[18px] [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-[#d6e1ff]/[0.12] [&::-webkit-slider-thumb]:bg-white';

function rangeBackground(min: number, max: number, value: number): string {
  const span = max - min;
  const filled = span > 0 ? ((value - min) / span) * 100 : 0;
  const clamped = Math.min(100, Math.max(0, filled));
  return `linear-gradient(to right, #ff82db 0%, #ff82db ${clamped}%, rgba(221,234,248,0.08) ${clamped}%, rgba(221,234,248,0.08) 100%)`;
}

/* ------------------------------------------------------------------ *
 * 声明表
 * ------------------------------------------------------------------ */

/** Quick Clip / Full Song 两档(宿主据此把 useAudioGeneration 指到对应模型)。 */
export type SongMode = 'quick' | 'full';

/**
 * 双模式 tab。`hint` 那截小字是**独立 span**(11px / font-normal / opacity-70),
 */
const SONG_MODES: { key: SongMode; label: string; hint: string }[] = [
  { key: 'quick', label: 'Quick Clip', hint: '30s' },
  { key: 'full', label: 'Full Song', hint: '~3 min' },
];

const MAX_REFERENCES = 10;

/**
 * `cassetteai/music-generator` 的 `duration` 是 required 的整数秒 10–180
 * 它没给 defaultValue)。
 */
const DURATION_MIN = 10;
const DURATION_MAX = 180;
const DURATION_DEFAULT = Math.round((DURATION_MIN + DURATION_MAX) / 2);

/**
 * 我们此前恒走 m:ss,于是 10 秒显示成 `0:10` —— 同一个滑杆两种读法,
 * 只在短档露馅。
 */
function formatSongDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const REFERENCE_MAX_MB = 20;

/**
 * `placeholder: x ? "An upbeat…" : "Mellow lo-fi…"`)。
 */
const PROMPT_PLACEHOLDER: Record<SongMode, string> = {
  quick: 'Warm jazz trio with brushed drums and a walking bass line',
  full: 'A summery indie-pop song with jangly guitars, a sing-along chorus and handclaps',
};

/**
 * 文本域字数上限 —— **端点包络,逐档不同**。
 *
 * Quick 档跑 `fal-ai/lyria3`,`prompt` 是 `minLength 1 / maxLength 5000`
 * (fal OpenAPI,2026-08-31 实拉);Full 档跑 cassetteai,`prompt` 没有上限,
 * 5,001 字的稿子**先扣分再 422**,与 voice-clone 那条 1,000 是同一类偏离。
 **/
const PROMPT_MAX_LENGTH: Record<SongMode, number> = {
  quick: 5_000,
  full: 10_000,
};

/**
 * 风格胶囊池 —— **一个池子 12 颗,不是三批写死**。
 *
 *   Pop / Lo-fi / Cinematic / Electronic / Reggae / Orchestral / R&B /
 *   Folk / Jazz / Ambient / Rock / Classical
 * (`pickChipBatch`)。
 *
 * 一句能直接跑的描述塞进 prompt」,这件事我们自己写得出来;标签是功能面(用户
 * 看得见、要逐颗对得上),文案不是。
 */
const STYLE_PRESETS: { label: string; sample: string }[] = [
  {
    label: 'Pop',
    sample:
      'Bright modern pop with punchy drums, warm synth pads and a hook that lands in the first ten seconds.',
  },
  {
    label: 'Lo-fi',
    sample:
      'Dusty lo-fi beat with a lazy swing, vinyl crackle and a mellow Rhodes loop under soft tape hiss.',
  },
  {
    label: 'Cinematic',
    sample:
      'Sweeping cinematic score, layered strings over low brass swells, building slowly to one wide climax.',
  },
  {
    label: 'Electronic',
    sample:
      'Driving electronic track with an analog bassline, tight hi-hats and a wide euphoric drop.',
  },
  {
    label: 'Reggae',
    sample:
      'Easy reggae groove with an offbeat guitar skank, deep dub bass and a one-drop drum pattern.',
  },
  {
    label: 'Orchestral',
    sample:
      'Full orchestra, woodwinds carrying the theme, timpani rolls under the final phrase.',
  },
  {
    label: 'R&B',
    sample:
      'Slow R&B groove, sub bass, finger snaps and stacked background harmonies on the hook.',
  },
  {
    label: 'Folk',
    sample:
      'Warm acoustic folk song, fingerpicked guitar, a little harmonica and the feel of a room with four people in it.',
  },
  {
    label: 'Jazz',
    sample:
      'Late-night jazz trio: brushed drums, walking upright bass and a piano that keeps wandering off the melody.',
  },
  {
    label: 'Ambient',
    sample:
      'Slow ambient drift, long reverb tails, almost no percussion, the kind of thing that fills a room quietly.',
  },
  {
    label: 'Rock',
    sample:
      'Garage rock with overdriven guitars, a loose live drum kit and one very loud chorus.',
  },
  {
    label: 'Classical',
    sample:
      'Late-Romantic piano piece, rich harmony, rubato phrasing and one long diminuendo at the end.',
  },
];

type SongControlKey = 'bpm' | 'intensity' | 'key';

/**
 * `C D E F G A B` + `C# D# F# G# A#` —— **7 个自然音在前、5 个升音在后**,
 * 而不是 C C# D D# … 那样的半音阶。
 *
 * 一排,5 个升音抬升在缝间)+ 下方 `Major | Minor` 二选一;它的 zod 也从
 * 12 枚枚举放宽成 `^[A-Za-z0-9#b ]+$` 的串(如 `C# minor`)。这里跟进同款。
 */
const NATURAL_KEYS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
/**
 * 黑键 `left = (position - 0.3) / 7`、宽 `0.6 / 7`,悬垂叠在白键行顶沿 ——
 * C#=1 / D#=2 / F#=4 / G#=5 / A#=6(E/B 右边没有黑键,和真钢琴一样)。
 */
const SHARP_KEYS: { value: string; position: number }[] = [
  { value: 'C#', position: 1 },
  { value: 'D#', position: 2 },
  { value: 'F#', position: 4 },
  { value: 'G#', position: 5 },
  { value: 'A#', position: 6 },
];
/**
 * 光秃秃一个 `C`,调式要再点一下才有;点已选中的那颗会取消回 null)。
 */
type KeyMode = 'Major' | 'Minor' | null;

/** 面上能选的全部音名(白键 + 黑键),水合时用来认提示词里的调性句。 */
const ALL_KEYS: readonly string[] = [
  ...NATURAL_KEYS,
  ...SHARP_KEYS.map((sharp) => sharp.value),
];

/* ------------------------------------------------------------------ *
 * 局部部件
 *
 * Instrumental 行左槽那枚**不在这里** —— 它是 icons.tsx 的 `AudioBarsIcon`
 * (20 视框裸五条)。sound-effect 的 Loop 行用的是**同一枚**裸五条,两面同源所以
 * 放 icons.tsx。
 * ------------------------------------------------------------------ */

/*
 * 是打开 PromptExpandDialog(fields.tsx,两面共用)。帮助点(圈内「?」悬停气泡)
 * 走 fields.tsx 的 InfoHoverTip。
 */

/**
 * Song Control 的一行:字段名 + ⓘ + 右端「Auto + 开关」;Auto 关掉才露出下面的控件。
 *
 * 这一行就只有头,控件整块不渲染(不是 hidden)。读数只在 Auto 关掉后出现:开着的
 * 时候根本没有值可读,占位显示一个数字会让人以为那就是最终参数。
 */
function AutoRow({
  label,
  auto,
  onAutoChange,
  readout,
  info,
  infoLabel,
  children,
}: {
  label: string;
  auto: boolean;
  onAutoChange: (next: boolean) => void;
  readout: string;
  info: React.ReactNode;
  infoLabel?: string;
  children: React.ReactNode;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="text-[14px] font-medium text-white">
            {formCopy(label)}
          </span>
          <InfoHoverTip label={formCopy(infoLabel ?? 'Info')}>
            {info}
          </InfoHoverTip>
        </div>
        {/*
          `value!==undefined ? <读数/> : <span>Auto</span>`,两者从不同时出现。
          我们原来是「读数(可选)+ 恒显的 Auto」,于是关掉 Auto 之后这一行写着
          `120 Auto` —— 一个已经关掉的开关旁边还挂着 Auto 两个字,谁都会以为
          那 120 没生效。
        */}
        <div className="flex items-center gap-2">
          {auto ? (
            <span className="text-[11px] text-[#696e77]">
              {formCopy('Auto')}
            </span>
          ) : (

            <span className="text-[12px] text-[#696e77] tabular-nums">
              {readout}
            </span>
          )}
          <Switch
            checked={auto}
            onChange={onAutoChange}
            label={formCopy(`${label} auto`)}
          />
        </div>
      </div>
      {auto ? null : children}
    </div>
  );
}

/** 框内滑杆(与 SliderRow 的 `inset` 档同皮:12px 圆角框 + 轨道 + 两端说明)。 */
function SliderBox({
  label,
  value,
  min,
  max,
  step,
  minLabel,
  maxLabel,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  minLabel: string;
  maxLabel: string;
  onChange: (next: number) => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div className="flex w-full flex-col items-center justify-center gap-[2px] rounded-[12px] border border-solid border-[rgba(214,225,255,0.12)] bg-[#16181a] p-[12px]">
      <div className="flex h-6 w-full flex-col items-start justify-center">
        <input
          type="range"
          aria-label={formCopy(label)}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className={RANGE_CLASS}
          style={{ background: rangeBackground(min, max, value) }}
        />
      </div>
      <div className="flex w-full items-start justify-between text-[12px] leading-[16px] font-medium text-[#696e77]">
        <p className="shrink-0">{minLabel}</p>
        <p className="shrink-0">{maxLabel}</p>
      </div>
    </div>
  );
}

type ReferenceImage = {
  id: string;
  /** blob:(本地预览,<img> 用);素材库 / 水合来的就是 R2 地址本身。 */
  url: string;
  name: string;
  /**
   * R2 公网地址(提交送的是它)。null = 还在传或传失败 —— 提交前要等它。
   * 0042 那一轮接线:此前这一条只做本地预览,一张都不上传(诚实的死控件),
   * 现在选中即直传 /api/storage/upload-image(与 image 域同一条管线)。
   */
  remoteUrl: string | null;
};

/* ------------------------------------------------------------------ *
 * 提交体 ↔ 面板状态
 * ------------------------------------------------------------------ */

/**
 * 面上那几个档位 → 一句描述性提示词。
 *
 * lyria 的入参只有 `prompt` / `negative_prompt` / `seed` —— **没有** BPM、
 * 调号、时长、纯器乐这些键(逐条实测,见迁移 0033)。但这不代表那几个控件是
 * 摆设:这个模型的官方用法本来就是「把 Genre / Mood / Instrumentation /
 * Tempo 都写进提示词里」(端点 about 原文列了这份清单)。所以档位在这里被
 * 翻译成模型真正听得懂的词,而不是塞成未知字段(那是 422)。
 *
 * Auto 打开的那一项**不写进去**:Auto 的语义就是「你来定」,替它填一个数就是
 * 把用户没做的决定做了。
 *
 * ⚠️ 追加只发生在提交体里,输入框原样不动 —— 用户写的那段描述是他的稿子。
 * 追加的四句是**固定句式**,`decomposeMusicPrompt` 按同一套句式原路拆回来。
 */
export function musicPromptFor(input: {
  prompt: string;
  instrumental: boolean;
  auto: Record<SongControlKey, boolean>;
  bpm: number;
  intensity: number;
  songKey: string;
  keyMode: KeyMode;
}): string {
  const parts: string[] = [input.prompt.trim()];
  if (input.instrumental) parts.push('Instrumental only, no vocals.');
  if (!input.auto.bpm) parts.push(`Tempo around ${input.bpm} BPM.`);
  /*
   * Intensity 是 1–10 的数,直接写进提示词等于让模型猜「7 是多强」。翻成一句
   * 人话:1–3 calm、4–7 moderate、8–10 intense(与滑杆两端的 Calm/Intense 同源)。
   */
  if (!input.auto.intensity) {
    const word =
      input.intensity <= 3
        ? 'calm and restrained'
        : input.intensity <= 7
          ? 'moderately energetic'
          : 'high energy and intense';
    parts.push(`Overall feel: ${word}.`);
  }
  /*
   * 调式可以是 null(用户只挑了音名)。`In the key of C.` 是一句完整的话,
   * 硬补一个 major 等于替用户做了他没做的决定 —— 与上面 Auto 的纪律同源。
   */
  if (!input.auto.key)
    parts.push(
      input.keyMode
        ? `In the key of ${input.songKey} ${input.keyMode.toLowerCase()}.`
        : `In the key of ${input.songKey}.`
    );
  return parts.filter(Boolean).join(' ');
}

/** `decomposeMusicPrompt` 拆回来的控件值;缺的键 = 提示词尾部没有那一句。 */
export interface DecomposedMusicPrompt {
  /** 去掉我们自己追加的那几句之后,用户(或 Ori)真正写的那段。 */
  prompt: string;
  instrumental?: boolean;
  bpm?: number;
  intensity?: number;
  songKey?: string;
  keyMode?: KeyMode;
}

/**
 * `musicPromptFor` 的逆:把提交体里那段提示词按**我们自己的固定句式**从尾部
 * 原路拆回控件。
 *
 * 为什么要拆:提交体里没有 bpm / key / instrumental 这些键(见上),它们只活在
 * 提示词尾部。Change settings 水合时如果把整串原样塞回输入框,控件全是 Auto,
 * 用户一关 BPM 的 Auto,提交时就会**再追加一句** `Tempo around …` —— 同一件事
 * 在提示词里说两遍。拆回来之后:输入框只剩用户的稿子,控件按原值点亮,再提交
 *
 * 只认整句、只从尾部按拼接的逆序剥(调性 → 力度 → 速度 → 纯器乐):Ori 自己
 * 写的自由句(`… at 90 BPM`)不是这个句式,不会被误拆。Intensity 那句是 1–10
 * 折成三档的**有损**翻译,拆回时取各档中点(2 / 5 / 9)—— 再拼出来是同一句。
 */
export function decomposeMusicPrompt(composed: string): DecomposedMusicPrompt {
  let rest = composed.trim();
  const out: DecomposedMusicPrompt = { prompt: rest };
  const peel = (pattern: RegExp): RegExpExecArray | null => {
    const match = pattern.exec(rest);
    if (!match) return null;
    rest = rest.slice(0, match.index).trimEnd();
    return match;
  };

  const key = peel(/(?:^|\s)In the key of ([A-G]#?)(?: (major|minor))?\.$/);
  if (key) {
    const [, name, keyMode] = key;
    if (name && ALL_KEYS.includes(name)) {
      out.songKey = name;
      out.keyMode =
        keyMode === 'major' ? 'Major' : keyMode === 'minor' ? 'Minor' : null;
    } else {
      /* 面上没有的音名(E# / B#)不是我们拼的,原句留在稿子里。 */
      rest = composed.trim();
    }
  }
  const feel = peel(
    /(?:^|\s)Overall feel: (calm and restrained|moderately energetic|high energy and intense)\.$/
  );
  if (feel) {
    out.intensity =
      feel[1] === 'calm and restrained'
        ? 2
        : feel[1] === 'moderately energetic'
          ? 5
          : 9;
  }
  const tempo = peel(/(?:^|\s)Tempo around (\d{2,3}) BPM\.$/);
  if (tempo) {
    out.bpm = Math.min(300, Math.max(40, Number(tempo[1])));
  }
  if (peel(/(?:^|\s)Instrumental only, no vocals\.$/)) {
    out.instrumental = true;
  }

  out.prompt = rest;
  return out;
}

/** 面板交给宿主的提交体 = `useAudioGeneration.submit` 真正 POST 的 `input`(含 tool)。 */
export type MusicSubmitInput = {
  tool: AudioToolSlug;
  prompt: string;
  /** 只有 Full Song 档送:Auto = `DURATION_MAX`,关掉 Auto = 滑杆值。 */
  duration?: number;
  /** 视觉参考(lyria3 单张 `image_url`);面上收到几张都只送第一张。 */
  imageUrl?: string;
};

/** 面板一次水合要落的全部状态。 */
type PanelSeed = {
  mode: SongMode;
  prompt: string;
  instrumental: boolean;
  auto: Record<SongControlKey, boolean>;
  bpm: number;
  intensity: number;
  songKey: string;
  keyMode: KeyMode;
  autoDuration: boolean;
  durationSec: number;
  references: ReferenceImage[];
};

/** 工作台首帧的初值(与抽取前 MusicWorkbench 各 useState 的初值逐项相同)。 */
const DEFAULT_SEED: PanelSeed = {
  mode: 'quick',
  prompt: '',
  instrumental: false,
  auto: { bpm: true, intensity: true, key: true },
  bpm: 120,
  intensity: 5,
  songKey: 'C',
  keyMode: null,
  autoDuration: true,
  durationSec: DURATION_DEFAULT,
  references: [],
};

/**
 * 起手档位:模型段优先(宿主从提案 formId / model 解出来的 canonicalModelId),
 * 认不出再看提交体 —— Quick 档的 schema 根本不收 `duration`(`z.never()`),
 * 所以带时长键的提交体只可能来自 Full Song。缺席的那一档不落(tab 是灰的)。
 */
function resolveInitialMode(
  initialModelSlug: string | undefined,
  input: Record<string, unknown> | undefined,
  model: AudioToolModel | null,
  fullModel: AudioToolModel | null
): SongMode {
  if (initialModelSlug) {
    if (fullModel && initialModelSlug === fullModel.slug) return 'full';
    if (model && initialModelSlug === model.slug) return 'quick';
  }
  if (fullModel && typeof input?.duration === 'number') return 'full';
  return DEFAULT_SEED.mode;
}

/**
 * 提交体 → 面板状态(聊天模式的进场;工作台不传 initialInput,直接落默认)。
 */
function seedFromInput(
  input: Record<string, unknown> | undefined,
  mode: SongMode
): PanelSeed {
  const seed: PanelSeed = {
    ...DEFAULT_SEED,
    auto: { ...DEFAULT_SEED.auto },
    mode,
  };
  if (!input) return seed;

  if (typeof input.prompt === 'string') {
    const parsed = decomposeMusicPrompt(input.prompt);
    seed.prompt = parsed.prompt;
    if (parsed.instrumental) seed.instrumental = true;
    if (parsed.bpm !== undefined) {
      seed.auto.bpm = false;
      seed.bpm = parsed.bpm;
    }
    if (parsed.intensity !== undefined) {
      seed.auto.intensity = false;
      seed.intensity = parsed.intensity;
    }
    if (parsed.songKey !== undefined) {
      seed.auto.key = false;
      seed.songKey = parsed.songKey;
      seed.keyMode = parsed.keyMode ?? null;
    }
  }

  /*
   * 时长:Auto 开着送的就是满档 `DURATION_MAX`(面上那句 `~3 min`),所以满档
   * 回来仍是 Auto —— 两种落法拼出来的提交体一样,Auto 这一档读数更贴卡上的
   * 「~3 min」。其余值关掉 Auto 落滑杆,钳进端点包络(服务端 schema 已经闸过,
   * 这里只是不信任输入)。
   */
  if (
    mode === 'full' &&
    typeof input.duration === 'number' &&
    Number.isFinite(input.duration)
  ) {
    const seconds = Math.round(input.duration);
    if (seconds < DURATION_MAX) {
      seed.autoDuration = false;
      seed.durationSec = Math.min(
        DURATION_MAX,
        Math.max(DURATION_MIN, seconds)
      );
    }
  }

  /* 视觉参考已经在 R2 上,`remoteUrl` 直接就是它(与从素材库选来的同一落法)。 */
  if (typeof input.imageUrl === 'string' && input.imageUrl.length > 0) {
    const url = input.imageUrl;
    seed.references = [
      {
        id: crypto.randomUUID(),
        url,
        name: url.split('/').pop() ?? 'reference',
        remoteUrl: url,
      },
    ];
  }

  return seed;
}

/* ------------------------------------------------------------------ *
 * 面板
 * ------------------------------------------------------------------ */

/** 宿主可拿到的面板句柄:把一份提交体灌进面板(与 initialInput 同一套落位)。 */
export interface MusicFormPanelHandle {
  applyInput: (input: Record<string, unknown>) => void;
}

export interface MusicFormPanelProps {
  onDraftChange?: (draft: StudioFormDraft) => void;
  /** Optional ownership-aware upload used by project hosts. */
  onUploadFile?: (file: File) => Promise<string>;
  tool: AudioToolConfig; // audioToolBySlug('create-music')
  /** Quick Clip 档(`audio.music` → Lyria 3,固定 30s);null = 未上架。 */
  model: AudioToolModel | null;
  /**
   * Full Song 档(`audio.music_long` → Cassette,10–180s);null = 这一档未上架。
   *
   * 两档**各自独立地**可能缺席 —— 所以不是一个 model 加一个开关,而是两条。
   * 缺席的那一档把自己的 tab 闸死,另一档照常可用。
   */
  fullModel?: AudioToolModel | null;
  /** 起手模型(canonicalModelId,= 提案 formId 的模型段);决定落在哪一档。 */
  initialModelSlug?: string;
  /** 提案的表单值(= 这一面的提交体:tool / prompt / duration / imageUrl);面板据此水合字段。 */
  initialInput?: Record<string, unknown>;
  /**
   * 面板拼出提交体后交给宿主,**不自己 POST**;宿主返回 false 表示失败、面板保持打开。
   * `input` 的形状见 `MusicSubmitInput`;`meta.credits` 是面板估的价(宿主只用来对照)。
   */
  onSubmit: (
    input: Record<string, unknown>,
    meta: { formId: string; credits: number }
  ) => Promise<boolean>;
  onClose: () => void;
  /** 底部主钮文案(缺省 `Generate`);报价由面板自己渲染 `✦N`。 */
  submitLabel?: string;
  /** 'chat' = 顶栏 h2 + ✕、不渲染返回钮 / dock、浮层盖在自身;'workbench' = 工作台原行为。 */
  mode: 'chat' | 'workbench';
  /**
   * 浮层(参考图来源面板)的宿主:'right' = portal 进 `overlayContainer`(工作台
   * 右栏的 relative 容器,DOM 位置与抽取前一致);'self'(缺省)= 盖在面板自身的
   * relative 根上。
   */
  overlayHost?: 'right' | 'self';
  overlayContainer?: HTMLElement | null;
  panelRef?: Ref<MusicFormPanelHandle>;

  // —— 以下全是工作台宿主的加法(可选;聊天宿主一个都不必传)——

  /** 切 tab 后回报当前档位:工作台据此把 useAudioGeneration 指到那一档的模型。 */
  onModeChange?: (mode: SongMode) => void;
  /** 宿主的提交错误文案(useAudioGeneration.submitError),渲染在提交条上方;null = 无错。 */
  submitError?: string | null;
  /**
   * 宿主的在途态(useAudioGeneration.submitting):与面板自己的在途态 OR 起来。
   * 右栏失败格的「重来一次」直接调 hook 重发,面板不经手 —— 没有这一位,重发
   * 期间 Generate 仍可点。
   */
  submitting?: boolean;
}

export function MusicFormPanel({
  tool,
  model,
  fullModel = null,
  initialModelSlug,
  initialInput,
  onDraftChange,
  onUploadFile,
  onSubmit,
  onClose,
  submitLabel = 'Generate',
  mode: panelMode,
  overlayHost = 'self',
  overlayContainer = null,
  panelRef,
  onModeChange,
  submitError = null,
  submitting: hostSubmitting = false,
}: MusicFormPanelProps): ReactElement {
  const formCopy = useSharedFormCopy();
  const isWorkbench = panelMode === 'workbench';

  /*
   * 起手状态一次算齐(mount-only):工作台不传 initialInput,拿到的就是抽取前
   * 各 useState 的初值;聊天列拿提案的提交体反向落位。用惰性初值而不是 effect
   * 水合 —— 这一面没有记忆 / handoff 那种要排先后的进场路,首帧就该是对的。
   */
  const [seed] = useState<PanelSeed>(() =>
    seedFromInput(
      initialInput,
      resolveInitialMode(initialModelSlug, initialInput, model, fullModel)
    )
  );

  const [mode, setMode] = useState<SongMode>(seed.mode);
  const [prompt, setPrompt] = useState(seed.prompt);
  const [instrumental, setInstrumental] = useState(seed.instrumental);
  const [references, setReferences] = useState<ReferenceImage[]>(
    seed.references
  );
  /** 参考图来源面板(共用件):null = 关,否则是当前页签。 */
  const [refPicker, setRefPicker] = useState<ReferencePickerTab | null>(null);
  const [auto, setAuto] = useState<Record<SongControlKey, boolean>>(seed.auto);
  const [bpm, setBpm] = useState(seed.bpm);
  /** Intensity 1–10(实测默认 5);Auto 开着时不下发。 */
  const [intensity, setIntensity] = useState(seed.intensity);
  const [songKey, setSongKey] = useState(seed.songKey);
  const [keyMode, setKeyMode] = useState<KeyMode>(seed.keyMode);
  /**
   * Duration(只在 Full Song 档渲染):Auto 开着送满档 `DURATION_MAX`(面上那句
   * `~3 min`);关掉露出 Short↔Long 滑杆,落中点 `DURATION_DEFAULT`(95s = 1:35;
   * Quick 档整键不送(Lyria 没有时长键)。
   */
  const [autoDuration, setAutoDuration] = useState(seed.autoDuration);
  const [durationSec, setDurationSec] = useState(seed.durationSec);
  /** 面板自己的在途态:`await onSubmit(...)` 期间为真(宿主的那一位见 props)。 */
  const [submitting, setSubmitting] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  /**
   * 已发出的 objectURL 清单。
   *
   * 拿 ref 单独记一份而不是从 state 推:卸载时的清理函数只跑一次,闭包里捕获的是
   * 挂载那一帧的空数组 —— 直接读 state 会一张都收不回来,浏览器把这些 blob 一直
   * 挂到刷新为止。
   */
  const objectUrls = useRef<string[]>([]);
  useEffect(
    () => () => {
      objectUrls.current.forEach((url) => URL.revokeObjectURL(url));
      objectUrls.current = [];
    },
    []
  );

  /**
   * 当前档背后的那条模型。价签、formId、Generate 的「未上架」闸都按它算;
   * 工作台那只 useAudioGeneration 通过 onModeChange 跟着它走。
   */
  const activeModel = mode === 'full' ? fullModel : model;
  /** = 抽取前的 generation.ready(modelSlug 非 null);false 时 Generate 置灰。 */
  const ready = activeModel !== null;
  const credits = activeModel?.credits ?? tool.credits;
  const busy = submitting || hostSubmitting;

  /*
   * 切档回报宿主。走 ref 取最新回调:宿主多半传的是逐帧新建的箭头函数,直接入
   * 依赖会让这个 effect 每帧都跑一遍。
   */
  const onModeChangeRef = useRef(onModeChange);
  onModeChangeRef.current = onModeChange;
  useEffect(() => {
    onModeChangeRef.current?.(mode);
  }, [mode]);

  /**
   * 刷新钮换成随机抽 4 —— 见 fields.tsx 的 `pickChipBatch`。
   */
  const [chips, setChips] = useState(() => STYLE_PRESETS.slice(0, 4));
  const dirty = prompt.trim().length > 0 || references.length > 0;

  /**
   * 高亮哪一颗:**按内容比**,不是记「上次点了谁」。
   */
  const activeChip = STYLE_PRESETS.find(
    (preset) => preset.sample.trim() === prompt.trim()
  )?.label;

  const songKeyLabel = keyMode
    ? `${songKey} ${keyMode.toLowerCase()}`
    : songKey;

  const applyStyle = (sample: string) => setPrompt(sample);

  /** 把一份提交体灌进面板(panelRef.applyInput):与 initialInput 同一套落位。 */
  const applyInput = (input: Record<string, unknown>) => {
    const next = seedFromInput(
      input,
      resolveInitialMode(undefined, input, model, fullModel)
    );
    setMode(next.mode);
    setPrompt(next.prompt);
    setInstrumental(next.instrumental);
    setAuto(next.auto);
    setBpm(next.bpm);
    setIntensity(next.intensity);
    setSongKey(next.songKey);
    setKeyMode(next.keyMode);
    setAutoDuration(next.autoDuration);
    setDurationSec(next.durationSec);
    if (next.references.length > 0) setReferences(next.references);
  };
  useImperativeHandle(panelRef, () => ({ applyInput }));

  const addReferences = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const room = MAX_REFERENCES - references.length;
    if (room <= 0) {
      toast.info(`You can attach up to ${MAX_REFERENCES} visual references.`);
      return;
    }
    const chosen = Array.from(files)
      .filter((file) => file.type.startsWith('image/'))
      .slice(0, room);
    if (chosen.length === 0) return;
    const picked: ReferenceImage[] = chosen.map((file) => {
      const url = URL.createObjectURL(file);
      objectUrls.current.push(url);
      // crypto.randomUUID 在这里够用(仅当 React key / 删除定位),不需要稳定 id。
      return { id: crypto.randomUUID(), url, name: file.name, remoteUrl: null };
    });
    setReferences((prev) => [...prev, ...picked]);

    /*
     * 选中即直传(0042 接线):与 image 域同一条 /api/storage/upload-image
     * 管线,回 urls 与 files 同序。失败的那几张从投放区撤下并说一句 ——
     * 留一张「看着已就位、提交时其实没有」的缩略图,是把 422 递延给用户。
     */
    void (async () => {
      try {
        const form = new FormData();
        chosen.forEach((file) => form.append('files', file));
        form.append('history', '1');
        const res = onUploadFile
          ? null
          : await fetch('/api/storage/upload-image', {
              method: 'POST',
              body: form,
            });
        const payload = (
          onUploadFile
            ? { data: { urls: await Promise.all(chosen.map(onUploadFile)) } }
            : await res!.json()
        ) as { data?: { urls?: string[] } };
        const urls = payload.data?.urls ?? [];
        setReferences((prev) =>
          prev.flatMap((item) => {
            const index = picked.findIndex((p) => p.id === item.id);
            if (index === -1) return [item];
            const remoteUrl = urls[index];
            if (!remoteUrl) return [];
            return [{ ...item, remoteUrl }];
          })
        );
        if (urls.length < chosen.length)
          toast.error('Some references failed to upload — try them again.');
      } catch {
        setReferences((prev) =>
          prev.filter((item) => !picked.some((p) => p.id === item.id))
        );
        toast.error('Reference upload failed — please try again.');
      }
    })();
  };

  /**
   * 从**素材库 / 角色与世界**选参考图(共用的 `ReferencePickerPanel`,
   * 与 image / video 两域同一块面板)。
   *
   * 选来的 URL 已经在 R2 上,`remoteUrl` 直接就是它 —— 不用再走一遍
   * upload-image,那只会在桶里多一份同样的字节。
   */
  const addReferenceUrls = (urls: string[]) => {
    const room = MAX_REFERENCES - references.length;
    if (room <= 0) {
      toast.info(`You can attach up to ${MAX_REFERENCES} visual references.`);
      return;
    }
    const picked = urls
      .filter((url) => !references.some((item) => item.remoteUrl === url))
      .slice(0, room)
      .map((url) => ({
        id: crypto.randomUUID(),
        url,
        name: url.split('/').pop() ?? 'reference',
        remoteUrl: url,
      }));
    if (picked.length === 0) return;
    setReferences((prev) => [...prev, ...picked]);
  };

  /** 撤图。回收 objectURL 与改 state 分开写:updater 里做副作用在 StrictMode 下
      会被跑两遍,这类「顺手放在 setState 里」的清理是最难查的一类重复执行。 */
  const dropReference = (id: string) => {
    const target = references.find((item) => item.id === id);
    if (!target) return;
    URL.revokeObjectURL(target.url);
    objectUrls.current = objectUrls.current.filter((url) => url !== target.url);
    setReferences((prev) => prev.filter((item) => item.id !== id));
  };

  const clearAll = () => {
    references.forEach((item) => URL.revokeObjectURL(item.url));
    objectUrls.current = [];
    setReferences([]);
    setPrompt('');
  };

  /**
   * `Characters & Worlds` 两颗页签的面板,不是系统文件选择器)。
   * 面板的 Images 页签里自带「上传」入口,散图这条路没有丢。
   */
  const openPicker = () => setRefPicker('images');

  /**
   * PromptExpandDialog,双向绑定同一个 prompt state。
   */
  const [expandOpen, setExpandOpen] = useState(false);

  /**
   * 提交:拼出与 `useAudioGeneration.submit` 真正 POST 的 `input` 同形的提交体,
   * 交给宿主。工作台宿主拿它调 hook(幂等键 / 登录闸都在 hook 里);聊天宿主拿它
   * 走 PATCH + confirm。宿主回 false = 没受理,面板原样留着。
   */
  const buildDraftInput = (): MusicSubmitInput => {
    const referenceUrl = references.find((item) => item.remoteUrl)?.remoteUrl;
    return {
      tool: tool.slug,
      prompt: musicPromptFor({
        prompt,
        instrumental,
        auto,
        bpm,
        intensity,
        songKey,
        keyMode,
      }),
      /*
       * 时长**只有 Full Song 档送得出去**:Quick Clip 走 Lyria 3,
       * 那条端点连一个时长键都没有(固定 30 秒),送过去是未知字段
       * 422 —— 服务端 schema 也只给 audio.music_long 那条 spec
       * 声明了 durationRange,别的面整键不收。
       * Auto 开着 = 满档 180(面上那句 `~3 min`);关掉才用滑杆值。
       */
      ...(mode === 'full'
        ? { duration: autoDuration ? DURATION_MAX : durationSec }
        : {}),
      /*
       * 视觉参考(0042 接线):fal 的 lyria3 只收**单张**
       * 直连 Google 才有的能力,fal 车道给不了,先按供给侧的
       * 真实包络送。Full Song(cassetteai)没有图参数,适配器
       * 会静默不落这个键。
       */
      ...(referenceUrl ? { imageUrl: referenceUrl } : {}),
    };
  };
  useFormDraftPublisher(
    onDraftChange && activeModel
      ? {
          formId: creationFormId(tool.slug, activeModel.slug),
          values: buildDraftInput(),
        }
      : null,
    onDraftChange
  );

  const handleGenerate = async () => {
    if (busy || !activeModel) return;
    const input = buildDraftInput();
    setSubmitting(true);
    try {
      await onSubmit(input, {
        formId: creationFormId(tool.slug, activeModel.slug),
        credits,
      });
    } finally {
      setSubmitting(false);
    }
  };

  /*
   * 浮层落点。工作台:portal 进右栏的 relative 容器 —— DOM 位置与抽取前完全
   * 一致(`absolute inset-2` 的来源面板量的就是那个容器),React 树上仍归面板。
   * 首帧宿主容器还没挂上(callback ref 下一帧才到)时先落自身 —— 那一帧面板
   * 是关着的,看不出差别。聊天:盖在面板自己的 relative 根上。
   */
  const mountOverlays = (node: ReactElement) =>
    overlayHost === 'right' && overlayContainer
      ? createPortal(node, overlayContainer)
      : node;

  return (
    <div
      data-testid="music-form-panel"
      data-mode={panelMode}
      className={`relative flex h-full min-h-0 flex-1 flex-col ${
        isWorkbench ? '' : 'overflow-hidden bg-[#121314]'
      }`}
    >
      {isWorkbench ? (

        <WorkbenchHeader
          title={formCopy(tool.title)}
          backHref={AUDIO_SUITE_ROUTE}
        />
      ) : (
        /*
         * h2 600 16/24 + 右上 36 见方的圆形 ✕;没有返回钮(这不是一个页面)。
         */
        <header className="flex h-14 shrink-0 items-center justify-between py-2 pr-2 pl-4">
          <h2 className="min-w-0 truncate text-[16px] leading-6 font-semibold text-white">
            {formCopy(tool.title)}
          </h2>
          <button
            type="button"
            aria-label={formCopy('Close')}
            onClick={onClose}
            className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
          >
            <X size={16} />
          </button>
        </header>
      )}

      {/* min-h-0:flex 列里 flex-1 的 min-height 默认是 auto,漏掉这条滚动区
          就收缩不到内容以下,overflow-y-auto 形同虚设,左列被表单撑破。 */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* min-h-full 是给粘底 Generate 条撑参照系的:sticky 只在自己父盒范围里
            粘,表单短于一屏时父盒也得铺满滚动视口。onSubmit 拦一道是保险 ——
            表单里没有 submit 钮,但任何一次隐式提交都会把页面 GET 走。 */}
        <form
          onSubmit={(event) => event.preventDefault()}
          className="flex min-h-full flex-col px-2 pb-0"
        >
          <div className="flex flex-1 flex-col gap-[8px] px-[6px] md:gap-[12px] md:px-[8px]">
            {/* --- 1. Quick Clip / Full Song 双模式 tab --- */}
            {/* 语义走 `group + aria-pressed` 而不是 tablist/tab:这两颗切的是
                「出多长的曲子」,底下并没有一块随之整体替换的 tabpanel。挂了
                tab 角色却没有 panel,读屏会念出一个不存在的面板;而 tab 角色
                还欠一整套左右方向键漫游,不写就是半个假控件。 */}
            <div
              role="group"
              aria-label={formCopy('Song length')}
              className="flex gap-[4px] rounded-[12px] bg-[#16181a] p-[4px]"
            >
              {SONG_MODES.map((item) => {
                const active = item.key === mode;
                /*
                 * 两档各自独立地可能未上架。缺席的那一档**禁用自己**,
                 * 另一档照常可用 —— 而不是整面写「no model is live」。
                 * 让用户点进一颗必然失败的 tab,比灰着更糟。
                 */
                const enabled =
                  item.key === 'full' ? fullModel !== null : model !== null;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    disabled={!enabled}
                    title={formCopy(
                      enabled
                        ? undefined
                        : 'This length is not available right now.'
                    )}
                    onClick={() => setMode(item.key)}
                    className={`min-h-[44px] flex-1 rounded-[8px] !border-0 px-[12px] py-[8px] text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      active
                        ? '!bg-[#fb23c2] text-white/85'
                        : '!bg-transparent text-[#696e77] enabled:hover:text-white'
                    } ${enabled ? 'cursor-pointer' : ''}`}
                  >
                    {formCopy(item.label)}
                    <span className="ml-1 text-[11px] font-normal opacity-70">
                      {item.hint}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* --- 2. Prompt 卡(参考条 + 文本域 + 工具条)---
                长的是文本域而不是底下的空白。 */}
            <SectionCard
              title={formCopy('Describe your song')}
              className="flex-1"
              bodyClassName=""
              titleTrailing={

                <InfoHoverTip label={formCopy('Prompting tips')}>
                  {formCopy(
                    'Name the genre, mood and instruments. Section tags such as [Verse] and [Chorus] shape the structure, and reference images can set the mood.'
                  )}
                  <p className="mt-2">
                    {formCopy('More details in the')}
                    {formCopy(' ')}
                    <a
                      href="https://deepmind.google/models/lyria/prompt-guide/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline"
                    >
                      {formCopy('Lyria 3 prompting guide')}
                    </a>
                  </p>
                </InfoHoverTip>
              }
              actions={
                <button
                  type="button"
                  aria-label={formCopy('Expand')}
                  onClick={() => setExpandOpen(true)}
                  className={`${GHOST_BUTTON} size-8 rounded-[10px] text-[#b0b4ba] [&_svg]:size-4`}
                >
                  <MaximizeIcon />
                </button>
              }
            >
              <div className="relative flex w-full flex-col items-start justify-center gap-1 rounded-xl border border-[rgba(211,237,248,0.11)] bg-[#101112] p-1">
                {/* 视觉参考条。**与 image / video 两域同一个组件** ——
                    `Add visual references` + Optional 徽章 + 第二行
                    `JPEG/PNG/WEBP, N MB max`,右上角 count/max)。 */}
                <div className="w-full">
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(event) => {
                      addReferences(event.target.files);
                      // 同一张图连选两次也要能触发 change:不清空 value 第二次
                      // 是「没变化」,浏览器根本不发事件。
                      event.target.value = '';
                    }}
                  />
                  <ReferenceField
                    label={formCopy('Add visual references')}
                    count={references.length}
                    max={MAX_REFERENCES}
                    maxMb={REFERENCE_MAX_MB}
                    refs={references.map((item) => item.url)}
                    onAdd={openPicker}
                    onRemove={(index) => {
                      const item = references[index];
                      if (item) dropReference(item.id);
                    }}
                  />
                </div>

                <div className="flex h-full min-h-0 w-full flex-1 flex-col px-2 pt-1.5 pb-4">
                  <PromptEditor
                    value={prompt}
                    onChange={setPrompt}
                    placeholder={formCopy(PROMPT_PLACEHOLDER[mode])}
                    ariaLabel={formCopy('Song description')}
                    minHeight={100}
                    maxLength={PROMPT_MAX_LENGTH[mode]}
                    className="text-[13px] leading-5 text-[#edeef0]"
                  />
                </div>

                <div className="flex w-full flex-wrap items-center justify-start gap-y-1 self-stretch">
                  <button
                    type="button"
                    aria-label={formCopy('Clear song description')}
                    disabled={!dirty}
                    onClick={clearAll}
                    className={`${GHOST_BUTTON} size-9 rounded-lg text-[#b0b4ba] disabled:text-[rgba(217,237,255,0.36)] [&_svg]:size-4`}
                  >
                    <TrashBoldIcon />
                  </button>
                </div>
              </div>
            </SectionCard>

            {/* --- 3. 风格胶囊行 ---
                2026-08-31 从 chunk 取回全串。 */}
            <TemplateChips
              items={chips.map((chip) => ({
                label: chip.label,
                icon: <AiVoiceNoteIcon size={14} />,
              }))}
              activeLabel={activeChip}
              onPick={(label) => {
                const picked = chips.find((chip) => chip.label === label);
                if (picked) applyStyle(picked.sample);
              }}
              onShuffle={() => setChips(pickChipBatch(STYLE_PRESETS))}
            />

            {/* --- 4. Instrumental 开关行 ---
                (48 图标槽 + 两行字 + 右端控件),差别只在右端放的是开关。 */}
            <ModelRow
              caption={formCopy('Instrumental')}
              value={instrumental ? 'On' : 'Off'}
              icon={<AudioBarsIcon size={20} />}
              variant="toggle"

              onClick={() => setInstrumental((prev) => !prev)}
              trailing={
                <Switch
                  checked={instrumental}
                  onChange={setInstrumental}
                  label={formCopy('Instrumental')}
                />
              }
            />

            {/* --- 5. Song Control(Optional)--- */}
            <SectionCard
              title={formCopy('Song Control')}
              badge="Optional"
              bodyClassName="px-[12px] pb-[12px] flex flex-col gap-4"
            >
              {/*
                实证同构:`x && <Duration…>`,`x = 'lyria-3-pro-preview'===model`
                (= Full Song 那颗 tab)。Quick 档 30s 是 tab 定死的,没有可调
                的东西。

                10–180,因为 Full Song 跑的是 `cassetteai/music-generator`,
                它的 `duration` 是 **required 整数秒 10–180**(fal OpenAPI,
                或 184 秒,**先扣分再 422**。
              */}
              {mode === 'full' ? (
                <AutoRow
                  label={formCopy('Duration')}
                  auto={autoDuration}

                  onAutoChange={(next) => {
                    setAutoDuration(next);
                    if (!next) setDurationSec(DURATION_DEFAULT);
                  }}
                  readout={formatSongDuration(durationSec)}
                  info="Track length. Auto lets the model decide from your prompt."
                >
                  <SliderBox
                    label={formCopy('Duration')}
                    value={durationSec}
                    min={DURATION_MIN}
                    max={DURATION_MAX}
                    step={1}
                    minLabel="Short"
                    maxLabel="Long"
                    onChange={setDurationSec}
                  />
                </AutoRow>
              ) : null}
              <AutoRow
                label={formCopy('BPM')}
                auto={auto.bpm}
                onAutoChange={(next) => {
                  setAuto((prev) => ({ ...prev, bpm: next }));
                  if (!next) setBpm(120);
                }}
                readout={String(bpm)}
                info="Beats per minute: control the song's speed. Slow it down for a chill vibe, speed it up for more energy."
              >
                <SliderBox
                  label={formCopy('BPM')}
                  value={bpm}
                  min={40}
                  max={300}
                  step={1}
                  minLabel="Slow"
                  maxLabel="Fast"
                  onChange={setBpm}
                />
              </AutoRow>

              {/*
                Intensity:滑杆 1–10、默认 5、两端 `Calm` ↔ `Intense`
                逐条对上)。
              */}
              <AutoRow
                label={formCopy('Intensity')}
                auto={auto.intensity}
                onAutoChange={(next) => {
                  setAuto((prev) => ({ ...prev, intensity: next }));
                  if (!next) setIntensity(5);
                }}
                readout={String(intensity)}
                info="How powerful the music sounds, from calm and quiet to loud and driving."
              >
                <SliderBox
                  label={formCopy('Intensity')}
                  value={intensity}
                  min={1}
                  max={10}
                  step={1}
                  minLabel="Calm"
                  maxLabel="Intense"
                  onChange={setIntensity}
                />
              </AutoRow>

              <AutoRow
                label={formCopy('Key')}
                auto={auto.key}
                onAutoChange={(next) => {
                  setAuto((prev) => ({ ...prev, key: next }));
                  if (!next) {
                    setSongKey('C');
                    setKeyMode(null);
                  }
                }}
                readout={songKeyLabel}
                infoLabel="Key info"
                info="Musical key. Major keys tend to sound bright; minor keys tend to sound darker."
              >
                {/*
                  ① 整块包在描边面板里(`bg-…panel-surface border p-[8px]
                     md:p-[12px] rounded-[12px]`,与 SliderBox 同一张皮);
                  ② 白键 7 颗 `flex gap-[2px]`、`flex-1 h-[48px]
                     rounded-b-[6px] items-end pb-1.5 text-[11px]`(只圆
                     下角、字贴底 —— 真钢琴形);
                  ③ 黑键 5 颗 absolute `top-0 h-[30px] rounded-b-[4px] z-10`
                     从面板顶沿**悬垂叠在白键上部**,宽 0.6/7、
                     left=(position−0.3)/7;
                  ④ Major/Minor 是裸 `flex gap-1` 两颗,选中**品牌粉实底**,
                     没有容器胶囊。
                  调式可不选(再点取消)与整串读数是 08-31 就对上的语义,不动。
                */}
                <div className="flex flex-col gap-2 rounded-[12px] border border-solid border-[rgba(214,225,255,0.12)] bg-[#16181a] p-[8px] md:p-[12px]">
                  <div className="relative select-none">
                    <div className="flex gap-[2px]">
                      {NATURAL_KEYS.map((item) => {
                        const selected = item === songKey;
                        return (
                          <button
                            key={item}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => setSongKey(item)}
                            className={`flex h-[48px] flex-1 cursor-pointer items-end justify-center rounded-b-[6px] !border-0 pb-1.5 text-[11px] font-semibold transition-colors ${
                              selected
                                ? '!bg-[#fb23c2] text-white'
                                : '!bg-[rgba(221,234,248,0.08)] text-[#696e77] hover:!bg-[rgba(211,237,248,0.11)]'
                            }`}
                          >
                            {item}
                          </button>
                        );
                      })}
                    </div>
                    {SHARP_KEYS.map((sharp) => {
                      const selected = sharp.value === songKey;
                      return (
                        <button
                          key={sharp.value}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setSongKey(sharp.value)}
                          style={{
                            left: `${((sharp.position - 0.3) / 7) * 100}%`,
                            width: `${(0.6 / 7) * 100}%`,
                          }}
                          className={`absolute top-0 z-10 flex h-[30px] cursor-pointer items-end justify-center rounded-b-[4px] !border-0 pb-1 text-[9px] font-semibold transition-colors ${
                            selected
                              ? '!bg-[#fb23c2] text-white'
                              : '!bg-[#101112] text-[#696e77] hover:!bg-[#16181a]'
                          }`}
                        >
                          {sharp.value}
                        </button>
                      );
                    })}
                  </div>
                  <div
                    role="group"
                    aria-label={formCopy('Key mode')}
                    className="flex gap-1"
                  >
                    {(['Major', 'Minor'] as const).map((item) => {
                      const selected = item === keyMode;
                      return (
                        <button
                          key={item}
                          type="button"
                          aria-pressed={selected}
                          // `C` 与 `C major` 不是同一个提示词。
                          onClick={() =>
                            setKeyMode((prev) => (prev === item ? null : item))
                          }
                          className={`flex-1 cursor-pointer rounded-[8px] !border-0 py-[5px] text-[12px] font-semibold transition-colors ${
                            selected
                              ? '!bg-[#fb23c2] text-white'
                              : '!bg-transparent text-[#696e77] hover:!bg-[rgba(221,234,248,0.08)] hover:text-white'
                          }`}
                        >
                          {item}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </AutoRow>
            </SectionCard>
          </div>

          {submitError ? (
            <p className="px-[12px] pb-1 text-[12px] leading-[18px] text-[#ff6b6b]">
              {submitError}
            </p>
          ) : null}
          {!ready ? (
            <p className="px-[12px] pb-1 text-[12px] leading-[18px] text-[#696e77]">
              {formCopy(
                'This tool is not available right now — no model is live for it.'
              )}
            </p>
          ) : null}
          <GenerateBar
            credits={credits}
            disabled={
              prompt.trim().length === 0 ||
              !ready ||
              busy ||
              /*
               * 参考图还在传时闸住:提交送的是 R2 公网地址,没传完那一位
               * 是 null —— 静默丢图提交,比多等两秒更糟(用户以为图生效了)。
               */
              references.some((item) => item.remoteUrl === null)
            }
            label={formCopy(busy ? 'Generating…' : submitLabel)}
            onClick={() => void handleGenerate()}
          />
        </form>
      </div>

      {/* Expand 钮的目标形态(fixed 全屏遮罩,挂哪都行,放表单外免得吃
          onSubmit 的锁);placeholder / 上限随档位走,与面内输入框同一道闸。 */}
      <PromptExpandDialog
        open={expandOpen}
        title={formCopy('Describe your song')}
        value={prompt}
        placeholder={formCopy(PROMPT_PLACEHOLDER[mode])}
        maxLength={PROMPT_MAX_LENGTH[mode]}
        onChange={setPrompt}
        onClose={() => setExpandOpen(false)}
      />

      {/* 域 dock 只属于工具页;聊天列里这块面板是覆盖层,底下已经是聊天的壳。 */}
      {isWorkbench ? <SuiteDock active="audio" /> : null}

      {/*
        参考图的「从哪儿选」面板 —— **与 image / video 两域同一块**。
        SSR 里也能看到 `Images | Characters & Worlds` 这两颗页签。
        工作台模式 portal 回右栏的 relative 容器(它是 `absolute inset-2` 一档,
        没有定位祖先就会飞到 <body> 的左上角);聊天模式盖在本面板的 relative 根上。
      */}
      {mountOverlays(
        <ReferencePickerPanel
          open={refPicker !== null}
          tab={refPicker ?? 'images'}
          onTabChange={setRefPicker}
          onClose={() => setRefPicker(null)}
          onPickImage={(src) => addReferenceUrls([src])}
          onPickEntity={(refs) => addReferenceUrls(refs)}
          selectedUrls={references.map((item) => item.remoteUrl)}
          remainingSlots={Math.max(0, MAX_REFERENCES - references.length)}
        />
      )}
    </div>
  );
}
