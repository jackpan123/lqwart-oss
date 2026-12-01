/**
 * 音频域 creation forms —— Audio Suite 五个面 + transcribe-audio(0109,
 *
 * 形状与 `video-forms.ts` 的**工具面**那一批同款:一个工具 ← 一条模型、
 * 按次计价、价签与 model_price 同源。这里只负责三件事:
 *   1. 定 capability(`audio.tts` / `audio.music` / …);
 *   2. 把必填闸在**服务端**兜住;
 *   3. 把面级参数以**中性语义名**透传。
 *
 * 端点方言(tts 的台词键叫 `text`、lyria2 没有时长键、voice-changer 不吃
 * text)**不在这里** —— 它活在 `extensions/ai/fal/audio.ts` 的方言表里。
 * 两处各翻译一遍,漂移只是时间问题。
 *
 * ## 为什么服务端还要再闸一道必填
 *
 * UI 已经把 Generate 按同样的条件置灰了,但直接打 API 的请求也必须兜住:
 * 少一条 `audioUrl` 是供应商侧 422 终态失败,而那一单用户已经付过钱了
 * (与 image-forms 的 cappedImageCount、video-forms 的 needs 同一条纪律)。
 */
import { z } from 'zod';

import type { AudioToolModel } from '@/shared/models/audio-catalog';

import type { CreationFormDef } from './types';

/** 一个面需要的主输入。缺了就是 422/白扣费。 */
type AudioToolNeed = 'audio';

export const AUDIO_TOOL_SPECS: readonly {
  /** = /suite 路由段 = 溯源 tool 值。 */
  tool: string;
  capability: string;
  needs: readonly AudioToolNeed[];
  /**
   * prompt 必填。
   *
   * 五个面里四个必填,但**理由各不相同**:
   * - voice-over / music / sound-effect:prompt 就是端点的 required 字段
   *   (`text` / `prompt`),没有它连请求都发不出去;
   * - voice-clone:端点的 required 只有 `audio_url`,`text` 是可选的
   *   **试听台词** —— 但不给 text 时端点只建音色、`audio` 回 null,我们这条
   *   链就会在「取结果」判无产物而失败(钱已扣)。所以这一面把试听词也做成
   *   必填,是为了让「供应商成功」与「我们成功」是同一件事。
   * - voice-changer:换的是音色不是内容,端点根本不吃 text,故 false。
   * - transcribe-audio(0109):whisper 的 `prompt` 只是识别提示(角色名/术语
   *   拼写),有没有都能转写 —— 故 false,有值走 toolParams.promptHint。
   */
  promptRequired?: boolean;
  /**
   * (2026-08-31 逐条复拉 fal OpenAPI 复核):
   *
   * |---|---|---|---|
   * | voice-clone       | `fal-ai/minimax/voice-clone`        | `text` 1,000 | 5,000(它跑 Fish) |
   * | create-sound-effect | `fal-ai/elevenlabs/sound-effects` | `text` 450   | 1,000(它直连 ElevenLabs) |
   * | create-music 快档  | `fal-ai/lyria3`                     | `prompt` 5,000 | 10,000 |
   * | create-voice-over v3 | eleven v3                         | `text` 5,000 | 5,000(这条两边同) |
   *
   * 已按同一组数收口,这一道是给绕过 UI 的直接调用兜底(zod 打回 400,
   * 在扣费之前)。
   */
  promptMaxLength?: number;
  /**
   * 时长键的值域(秒)。**缺省 = 这一面不收 duration 这个键**。
   *
   * 此前五个面共用一条 `z.number().min(0.5).max(22)`,那是 sound-effect 的
   * 值域 —— 于是别的面想加时长就得去动这条共享值域,一动就拆掉 sound-effect
   * 的闸(端点硬性 0.5–22,越界 422 而钱已经扣了)。按面各自声明,谁也不碍着谁。
   */
  durationRange?: { min: number; max: number };
}[] = [
  {
    tool: 'create-voice-over',
    capability: 'audio.tts',
    needs: [],
    promptRequired: true,
  },
  {
    /*
     * (eleven_multilingual_v2 / eleven_v3 / minimax-speech-2-8-hd /
     * minimax-speech-2-8-turbo),此前我们只有第一条。一面多模型 = 多条
     * capability(理由见下方 create-music 两档的注释),主档仍是 v2
     * (AUDIO_CAPABILITY_BY_TOOL 取首条,声明顺序即档位顺序)。
     *
     * eleven-v3 的入参**远少于 v2**:只有 text(≤5000)/ voice / stability /
     * 也因此一根滑杆都不摆。方言层(fal/audio.ts)按端点各落各的键。
     */
    tool: 'create-voice-over',
    capability: 'audio.tts_eleven_v3',
    needs: [],
    promptRequired: true,
    promptMaxLength: 5_000,
  },
  {
    /*
     * MiniMax Speech 2.8 两档:voice_setting{voice_id,speed,vol,pitch,emotion}
     * + voice_modify{pitch,intensity,timbre}。也是 My Voice(用户克隆/设计出的
     * custom_voice_id)唯一能用的 TTS —— ElevenLabs 不认 MiniMax 的音色 id。
     */
    tool: 'create-voice-over',
    capability: 'audio.tts_minimax_hd',
    needs: [],
    promptRequired: true,
    promptMaxLength: 10_000,
  },
  {
    tool: 'create-voice-over',
    capability: 'audio.tts_minimax_turbo',
    needs: [],
    promptRequired: true,
    promptMaxLength: 10_000,
  },
  {
    /*
     * Design a voice(Create Voice 弹窗右卡,0042 起从 toast 变真能力)。
     *
     * prompt = **音色描述**(不是台词);试听台词走 toolParams.previewText,
     * 方言层落到端点的 preview_text(≤500,required —— 方言有缺省兜底)。
     * 产物是「custom_voice_id + 预览 mp3」:预览走常规资产链,音色 id 由
     * executor 写进 user_voice(status='preview',用户在弹窗勾选后 PATCH
     * 每个 job 一条音色,不需要内核侧拆批。
     *
     * tool 值没有对应的 /suite 路由段(这一面是弹窗不是页面),取
     * 'design-voice' 作溯源标识 —— executor 按它决定 user_voice 的初始 status。
     */
    tool: 'design-voice',
    capability: 'audio.voice_design',
    needs: [],
    promptRequired: true,
    promptMaxLength: 2_000,
  },
  {
    tool: 'create-music',
    capability: 'audio.music',
    needs: [],
    promptRequired: true,
    // `fal-ai/lyria3` 的 `prompt` 是 `minLength 1 / maxLength 5000`。
    promptMaxLength: 5_000,
  },
  {
    /*
     * 同一个 tool 挂**两条** capability,是音频域第一次出现的形态。之所以不能
     * 复用 `audio.music`:一条 capability 只能有一条可选路由(两条同 priority
     * 的 enabled 路由会被判 ambiguous,投影回 null,整面 Generate 永久置灰),
     * 而两个档位本来就是两条不同的模型 —— Lyria 全家固定 30 秒,做不了 3 分钟。
     *
     * formId 是 `${tool}:${model.slug}`,两档的 model.slug 不同(lyria2 vs
     * cassette-music-full)→ 天然不撞,提交端点按 formId 就能分开受理。
     */
    tool: 'create-music',
    capability: 'audio.music_long',
    needs: [],
    promptRequired: true,
    // cassetteai/music-generator 的 `duration` 是**整数秒 10–180**(required)。
    durationRange: { min: 10, max: 180 },
    promptMaxLength: 10_000,
  },
  {
    tool: 'create-sound-effect',
    capability: 'audio.sfx',
    needs: [],
    promptRequired: true,
    /*
     * 写的是 1,000 —— 它直连 ElevenLabs,fal 这一层收得更窄。此前这一条整个
     * 没有闸:UI 不拦、schema 不拦,600 字的描述会一路走到供应商侧 422,
     * 而那一单已经扣过钱。
     */
    promptMaxLength: 450,
    // `duration_seconds` 是 anyOf 的 0.5–22(fal OpenAPI 实证)。面上那根滑杆
    // 曾经能拖到 30 —— 拖过 22 提交必被这一条打回 400,现已一并改回 22。
    durationRange: { min: 0.5, max: 22 },
  },
  {
    tool: 'voice-clone',
    capability: 'audio.clone',
    needs: ['audio'],
    promptRequired: true,
    promptMaxLength: 1_000,
  },
  {
    tool: 'voice-changer',
    capability: 'audio.sts',
    needs: ['audio'],
    /*
     * 的整秒数,由工作台在选中/直传后从媒体元数据探出并 `min(ceil(s), 30)`
     * 收口。30 这个天花板**不是端点包络**(fal 的 voice-changer 根本不收
     * duration,方言层也不下发它 —— 它只进内核计费),而是 kernel accept.ts
     * 的 MAX_BILLABLE_SECONDS:内核把计费秒数钳在 30、缺失按 30 收
     * (fail-closed),schema 放行 >30 的值只会让价签与实扣岔开。三处
     * (这里 / 内核 / 工作台价签)同一个 30,账实一致。
     */
    durationRange: { min: 1, max: 30 },
  },
  {
    /*
     * 工具的供给侧。required: 一段带人声的媒体(audioUrl 或 videoUrl;whisper
     * 的 `audio_url` 支持 mp4,视频源不需要先抽音轨 —— superRefine 里 'audio'
     * 这个 need 对两个键都认)。
     *
     * prompt 不必填:端点的 `prompt` 只是**识别提示**(角色名/术语拼写),
     * 走 toolParams.promptHint 可选透传,不是台词。
     *
     * durationRange 600 与内核 MAX_BILLABLE_SECONDS_BY_CAPABILITY 的
     * 产物是纯 JSON 转写:词级明细进 responseMeta.transcript,fal 适配器另编
     * 一份 .srt 的 data: URL 落可下载资产(fal/videos.ts 的 whisper 分支)。
     */
    tool: 'transcribe-audio',
    capability: 'audio.transcribe',
    needs: ['audio'],
    promptRequired: false,
    durationRange: { min: 1, max: 600 },
  },
];

/**
 * unit='second' 模型的计费秒数(与 kernel accept.ts 的 `billableSeconds`
 * 同一套语义):缺失/非法**取上限而不是回 1** —— 秒数回 1 是把一段 30 秒的
 * 音频按 1 秒收,绕过 UI 直打 API 的请求会只付零头。资金面 fail-closed:
 * 宁可对畸形请求多收,不可少收。正常链路上工作台恒送收口后的整秒,
 * 这里读到的就是价签乘过的那个数。
 *
 * 上限按面取(spec.durationRange.max,与内核 MAX_BILLABLE_SECONDS_BY_CAPABILITY
 * 同表):voice-changer 是 30,transcribe-audio 是 600(0109)—— 共用一个
 * 30 会把 10 分钟的转写按 30 秒估价,价签与实扣岔开。
 */
const DEFAULT_BILLABLE_AUDIO_SECONDS = 30;

function billableAudioSeconds(
  input: Record<string, unknown>,
  cap: number = DEFAULT_BILLABLE_AUDIO_SECONDS
): number {
  const parsed = Math.round(Number(input.duration));
  if (!Number.isFinite(parsed) || parsed < 1) return cap;
  return Math.min(parsed, cap);
}

/** 装配层要一次拿齐这些能力的模型。 */
export const AUDIO_TOOL_CAPABILITIES: readonly string[] = [
  ...new Set(AUDIO_TOOL_SPECS.map((spec) => spec.capability)),
];

/**
 * tool slug → **主档** capability(工作台服务端组件按 slug 取自己那条模型)。
 *
 * ⚠️ create-music 起有一个 tool 挂两条 capability(Quick Clip / Full Song),
 * 这张表只给出**第一条**(主档)。原来的写法是 `Object.fromEntries(map)` ——
 * 那会让**后出现的覆盖先出现的**,于是 create-music 的主档会静默变成
 * `audio.music_long`,Quick Clip 反倒取不到模型。改成显式取首条。
 */
export const AUDIO_CAPABILITY_BY_TOOL: Readonly<Record<string, string>> =
  AUDIO_TOOL_SPECS.reduce<Record<string, string>>((acc, s) => {
    if (!(s.tool in acc)) acc[s.tool] = s.capability;
    return acc;
  }, {});

/**
 * tool slug → 该面的**全部** capability(主档在前,按 SPECS 声明顺序)。
 *
 * 多档位的面(今天只有 create-music)靠它一次拿齐两条模型;单档的面拿到的是
 * 一个长度为 1 的数组,调用方不必分两种写法。
 */
export const AUDIO_CAPABILITIES_BY_TOOL: Readonly<
  Record<string, readonly string[]>
> = AUDIO_TOOL_SPECS.reduce<Record<string, string[]>>((acc, s) => {
  (acc[s.tool] ??= []).push(s.capability);
  return acc;
}, {});

const urlish = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

function audioToolInputSchema(spec: (typeof AUDIO_TOOL_SPECS)[number]) {
  return z
    .looseObject({
      tool: z.literal(spec.tool),
      /**
       * 三种语义共用这一个键:voice-over 是**台词**、music/sound-effect 是
       * **描述**、voice-clone 是**试听词**。之所以不拆成三个键,是因为下游
       * (lane 的 prompt 闸、job 表的 prompt 列、资产库的溯源展示)全站只认
       * 一个 prompt —— 拆开等于让每一层都要判「这单的提示词在哪个字段」。
       */
      prompt: spec.promptMaxLength
        ? z.string().max(spec.promptMaxLength).default('')
        : z.string().default(''),
      /** 源音频(voice-clone 的样本 / voice-changer 的待改人声)。 */
      audioUrl: z.string().optional(),
      /**
       * 秒。**按面声明**(spec.durationRange):今天只有 Create Sound Effects
       * 有这一位(0.5–22 的浮点秒);别的面没声明就整键不收 —— lyria2 固定
       * 30s 根本没有时长键,送了也只会被适配器静默丢弃,不如在受理层就说清楚。
       */
      duration: spec.durationRange
        ? z
            .number()
            .min(spec.durationRange.min)
            .max(spec.durationRange.max)
            .optional()
        : z.never().optional(),
      /**
       * 面级参数,键是中性语义名(`voice` / `stability` / `promptInfluence` /
       * `removeBackgroundNoise` …)。适配器的方言表按端点翻译。
       */
      toolParams: z.record(z.string(), z.unknown()).optional(),
    })
    .superRefine((input, ctx) => {
      const missing: string[] = [];
      /*
       * 'audio' 这个 need 认 audioUrl **或** videoUrl:whisper 的 audio_url
       * 收 mp4(transcribe-audio 的视频源直送,0109),voice-changer 的工作台
       * 也本就收视频源 —— 「需要一段带人声的媒体」才是这个 need 的语义。
       */
      if (
        spec.needs.includes('audio') &&
        !urlish(input.audioUrl) &&
        !urlish(input.videoUrl)
      )
        missing.push('audioUrl');
      if (spec.promptRequired && !urlish(input.prompt)) missing.push('prompt');
      for (const field of missing) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: `${field} is required for ${spec.tool}`,
        });
      }
    });
}

function audioToolForm(
  spec: (typeof AUDIO_TOOL_SPECS)[number],
  model: AudioToolModel
): CreationFormDef {
  return {
    formId: `${spec.tool}:${model.slug}`,
    tool: spec.tool,
    model: model.slug,
    inputSchema: audioToolInputSchema(spec),
    mediaInputs: spec.needs.includes('audio')
      ? { audio: { field: 'audioUrl' } }
      : {},
    resolve: (input) => ({
      capability: spec.capability,
      canonicalModelId: model.slug,
      /*
       * 原样透传:lane 的 parseVideoInput 认 camel 也认 snake,适配器按
       * providerModelId 决定落哪些键。这里**不**做键名翻译(同 video-forms)。
       */
      input,
    }),
    /*
     * 按秒计价的面(voice-changer 0072 起,transcribe-audio 0109 起)价签 =
     * 每秒积分 × 计费秒数,与内核 billableSeconds 同一公式(含 fail-closed
     * 上限,按面的 durationRange 取);unit='job' 的面仍按次全价 ——
     * 与 video-forms 同款分道。
     */
    estimateCredits: (input) =>
      model.unit === 'second'
        ? model.credits *
          billableAudioSeconds(input, spec.durationRange?.max)
        : model.credits,
  };
}

/**
 * 音频域全量表单。`models` 的键是 capability 全称(由 fetchAudioToolModels
 * 投影);某个面缺模型 = 那一面这一轮不上架,连带它的表单也不注册 ——
 * 提交端点查不到 formId 会 400,而不是配一张提交必失败的表单。
 */
export function buildAudioToolForms(
  models: ReadonlyMap<string, AudioToolModel>
): CreationFormDef[] {
  return AUDIO_TOOL_SPECS.flatMap((spec) => {
    const model = models.get(spec.capability);
    return model ? [audioToolForm(spec, model)] : [];
  });
}
