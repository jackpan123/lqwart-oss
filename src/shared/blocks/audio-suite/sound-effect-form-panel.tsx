'use client';

/**
 * Create Sound Effects 的表单面板 —— 工作台左栏抽出来的那一张(2026-09-02 批⑩)。
 *
 * 两个宿主,同一张表单:
 * - `SoundEffectWorkbench`(mode 'workbench'):`/suite/create-sound-effect[/{model}]`
 *   的左栏,`WorkbenchHeader`(返回钮 + h1)+ 表单 + 域 dock,提交由工作台的
 *   `useAudioGeneration(...).submit` 接走(幂等键 / 未登录跳登录 / 追单格照旧);
 * - Ori 聊天列的「Change settings」盖层(mode 'chat'):顶栏换成 h2 + ✕,不渲染
 *   返回钮与 dock;`initialInput`(提案的提交体)水合进字段,主钮把提交体交给
 *   宿主走 PATCH + confirm。
 *
 * 面板自己**不打网络**:提交体拼好就 `onSubmit(input, meta)` 交出去,宿主返回
 * false 表示没受理、面板保持打开。`input` 就是工作台一直以来传给
 * `generation.submit` 的那份 `AudioSubmitInput`(键名与 audio-forms 的 schema
 *
 * ## 形态(搬家不重绘)
 *
 * 逐层对位:h56 头 → Describe the sound 卡 → 4 颗胶囊 + 换一批 → Loop 开关行 →
 * Sound Control(Duration/Auto + Prompt Influence)→ 粘底 Generate ✦10。
 * 下面每一段 JSX、文案、类串都是从 sound-effect-workbench.tsx **原样搬过来**的,
 * 连注释一起 —— 改形态请对着规格改,别把「搬家」当成「重画」的机会。
 *
 * ⚠️ **这一面没有 Audio Model 行**。voice-over / voice-changer 那两面有,这面
 * 也刻意没有 `modelLabel`,就是这个原因)。模型段只活在 URL 上;所以这张面板
 * 也没有可切换的模型:`initialModelSlug` 只在 `model` 缺席(未上架,按钮本来就
 * 灰)时给 formId 兜个段,真正报出去的 formId 永远是 `model.slug` 那条 ——
 * 按钮上标的价就是它的价。
 *
 * (voice-over / music / voice-changer / voice-clone)全部 SUCCEEDED,只有这一面
 * 拿到 `PROVIDER_FAILED`:
 *
 *   fal result 400: {"detail":"Sound effect generation failed: headers: {...
 *
 * 真正的原因当时被 `falThrowHttpError` 的 300 字截断吃掉了(fal 把整段上游响应头
 * 转储摆在前面),已在同一轮把截断放宽到 1500 字。**这一面的根因待复测确认**。
 *
 * 送出去的参数是合法的:`text` 63 字、`prompt_influence` 0.3(端点默认值)、
 * Auto 时不下发 `duration_seconds` —— 逐条对过 OpenAPI。
 *
 * 表单状态全在本地 useState:不落库、不同步 URL、不写 creation-memory ——
 * 这一面在工作台时代就没有这三样(与图片面不同),两种 mode 下都没有页面级
 * 副作用,所以这里没有 `isWorkbench` 才跑的 effect。
 */
import {
  useImperativeHandle,
  useState,
  type ReactElement,
  type Ref,
} from 'react';
import {
  AudioLines,
  X,
} from 'lucide-react';
import { createPortal } from 'react-dom';

import { creationFormId } from '@/config/tools/form-id';
import type { OaIconProps } from '@/shared/blocks/icons/oa';
import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';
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

import { AUDIO_SUITE_ROUTE, type AudioToolConfig } from './data';
import {
  GenerateBar,
  InfoHoverTip,
  ModelRow,
  pickChipBatch,
  PromptExpandDialog,
  SectionCard,
  SliderRow,
  Switch,
  TemplateChips,
  WorkbenchHeader,
} from './fields';
import { AudioBarsIcon } from './icons';
import type { AudioToolModel } from './tool-model';
import type { AudioSubmitInput } from './use-audio-generation';

/* ------------------------------------------------------------------ *
 * 本面独有的图标
 *
 * 只有这一面用得到,所以留在这里而不是塞进 icons.tsx —— 公共图标文件每多一枚
 * 只被一处引用的图标,下一个人就要多判断一次「这枚还有人用吗」。
 *
 * Loop 行左槽那枚**不在这里** —— 它是 icons.tsx 的 `AudioBarsIcon`。
 * ------------------------------------------------------------------ */

/**
 * 胶囊左侧的 14px 均衡器图标(5 根竖条)。
 *
 * 这一面 4 颗胶囊用的**不是** `TemplateDocIcon`(voice-over 那面的文档图标),
 */
function EqualizerIcon({ size = 14, className }: OaIconProps) {
  return (
    <AudioLines size={size} className={className} aria-hidden />
  );
}

/*
 * ~~Prompt 卡头右端那枚 16px 图标是「复制」(前后两张纸)~~ —— **2026-09-01 证伪**。
 * 行为换成打开 PromptExpandDialog(fields.tsx,与 create-music 面共用)。
 */

/* ------------------------------------------------------------------ *
 * 本面独有的小件
 * ------------------------------------------------------------------ */

/**
 * 幽灵按钮皮(与 fields.tsx 里那份同源;那个常量没导出,这里只用到三处)。
 *
 * `disabled:text-text-icon-disable-default`(/56/76/112,
 * 该 token = rgba(217,237,255,0.36),见 )。只写 `opacity-50` 不够
 * 亮了将近一倍,在 #101112 的输入框上一眼能看出来。
 */
const GHOST_BUTTON =
  'flex items-center justify-center !bg-transparent !border-0 transition-colors ' +
  'hover:!bg-[rgba(221,234,248,0.08)] active:!bg-[rgba(211,237,248,0.11)] ' +
  'disabled:pointer-events-none disabled:opacity-50 disabled:text-[rgba(217,237,255,0.36)] ' +
  'focus-visible:outline-none';

/*
 * ~~贴在标题右边的 16px ⓘ(InfoDot,点击弹 toast)~~ —— **2026-09-01 撤**。
 * + `aria-haspopup="dialog"`),不是「圈内 i + 点击 toast」;三处全换成
 * fields.tsx 的 InfoHoverTip(与 create-music 面同一枚共用件)。
 */

/**
 * 下沉式 Prompt 框。
 *
 * 为什么不用 `fields.tsx` 的 `PromptTextarea`:那一份工具条右下**恒有字数计数**
 * 没有计数**( 那个 36px 高的工具条整行只有一个子节点)。
 *
 * textarea 渲染同一层皮」—— **那个取舍在 2026-08-23 被推翻了**。当时只把
 * tiptap 看成「加粗斜体」,漏掉了真正的差别:`<textarea>` 是替换元素,
 * min-content 高度恒等于 min-height,长提示词撑不动祖先链,只能在框里滚;
 * 框会变长、我们的不会」。现已统一走 `image-suite/prompt-editor.tsx`,那份
 * 只装 Document/Paragraph/Text/Placeholder,一项富文本能力都不引入。
 */
function SoundPromptBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div className="relative flex w-full flex-col items-start justify-center gap-1 rounded-xl border border-[rgba(211,237,248,0.11)] bg-[#101112] p-1">
      <div className="flex min-h-0 w-full flex-1 flex-col px-2 pt-1.5 pb-4">
        <PromptEditor
          value={value}
          onChange={onChange}
          placeholder={formCopy(placeholder)}
          ariaLabel={formCopy('Sound description')}
          minHeight={100}
          maxLength={PROMPT_MAX_LENGTH}
          className="text-[13px] leading-5 text-[#edeef0]"
        />
      </div>
      <div className="flex w-full flex-wrap items-center justify-start gap-y-1 self-stretch">
        <button
          type="button"
          aria-label={formCopy('Clear description')}
          disabled={value.length === 0}
          onClick={() => onChange('')}
          className={`${GHOST_BUTTON} size-9 rounded-lg text-[#b0b4ba] [&_svg]:size-4`}
        >
          <TrashBoldIcon />
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Duration 滑杆
 * ------------------------------------------------------------------ */

/**
 * 这里没直接用 `SliderRow` 的原因是它**自带标题行**,而 Duration 的标题行右端
 * 已经被 `Auto` 开关占了 —— 套过去会渲染出两行标题。改 `SliderRow` 加一个
 * trailing 槽也不行:那个文件有并行会话在依赖。
 */
const RANGE_CLASS =
  'h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none !border-0 ' +
  '[&::-moz-range-thumb]:size-[18px] [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-[#d6e1ff]/[0.12] [&::-moz-range-thumb]:bg-white ' +
  '[&::-webkit-slider-thumb]:size-[18px] [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-[#d6e1ff]/[0.12] [&::-webkit-slider-thumb]:bg-white';

/**
 * ElevenLabs `eleven_text_to_sound_v2` 的时长取值域。
 *
 * ⚠️ 上限**曾经写的是 30**,那是照 ElevenLabs 官网文档推断的,而端点不认:
 * `fal-ai/elevenlabs/sound-effects/v2` 的 OpenAPI 里 `duration_seconds` 是
 * 与方言层钳位(fal/audio.ts)也都写的 22。
 *
 * 三处对不齐的后果是**滑杆能拖到的位置提交必失败**:拖到 22.5 以上点 Generate,
 * 请求在自己的受理层就被 Zod 打回 400,用户看到「提交失败」,而面上那根滑杆
 * 明明允许他拖到那里。UI 的可达范围必须是端点包络的子集,不能反过来。
 *
 * 这也是「官网文档 ≠ 端点 schema」的又一例:真相源是 OpenAPI,不是产品文档。
 */
const DURATION_MIN = 0.5;
const DURATION_MAX = 22;
const DURATION_STEP = 0.5;
/** 关掉 Auto 时的落点。同样是推断值(取区间中段的整秒)。 */
const DURATION_DEFAULT = 5;

function DurationTrack({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  const formCopy = useSharedFormCopy();
  const filled = ((value - DURATION_MIN) / (DURATION_MAX - DURATION_MIN)) * 100;

  return (
    <div className="flex flex-col gap-1">
      <div className="flex w-full flex-col items-center justify-center gap-[2px] rounded-[12px] border border-solid border-[rgba(214,225,255,0.12)] bg-[#16181a] p-[12px]">
        <div className="flex h-6 w-full flex-col items-start justify-center">
          <input
            type="range"
            aria-label={formCopy('Duration in seconds')}
            min={DURATION_MIN}
            max={DURATION_MAX}
            step={DURATION_STEP}
            value={value}
            onChange={(event) => onChange(Number(event.target.value))}
            className={RANGE_CLASS}
            style={{
              background: `linear-gradient(to right, #ff82db 0%, #ff82db ${filled}%, rgba(221,234,248,0.08) ${filled}%, rgba(221,234,248,0.08) 100%)`,
            }}
          />
        </div>
      </div>
      <div className="flex justify-between px-[12px] text-[12px] leading-[16px] font-medium text-white">
        <span>{DURATION_MIN}s</span>
        <span>{DURATION_MAX}s</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 数据
 * ------------------------------------------------------------------ */

/**
 * 胶囊池 —— **一个池子 52 颗,不是三批写死**。
 *
 * 刷新钮**随机抽 4 颗**(`pickChipBatch`)。
 *
 * 根本没有 —— 首屏 4 颗一样,一按刷新就是两套完全不同的词。
 *
 * 要逐颗对得上),注入的样例句不是。
 */
const PROMPT_PRESETS: { label: string; sample: string }[] = [
  {
    label: 'Whoosh',
    sample:
      'A fast cinematic whoosh sweeping past from left to right, airy top end and a low sub-bass tail.',
  },
  {
    label: 'Magic',
    sample:
      'A shimmering magic sparkle — bright bell tones rising, then dissolving into a soft glittering glow.',
  },
  {
    label: 'Game',
    sample:
      'A retro 8-bit coin pickup: short, bright, a quick upward arpeggio with a clean square-wave tone.',
  },
  {
    label: 'Booms',
    sample:
      'A deep cinematic boom hitting hard on impact, followed by a long rumbling decay in a large hall.',
  },
  {
    label: 'Cartoon',
    sample:
      'A bouncy cartoon spring boing, then a comedic slide whistle falling away.',
  },
  {
    label: 'Animal',
    sample:
      'A large dog barking twice, close and aggressive, trailing into a low whimper.',
  },
  {
    label: 'Foley',
    sample:
      'Footsteps on loose gravel with clothing rustle and a set of keys jingling in a pocket.',
  },
  {
    label: 'Door',
    sample:
      'A heavy wooden door creaking open slowly on rusty hinges, latch clicking at the end.',
  },
  {
    label: 'Whistle',
    sample: 'A sharp referee whistle blast cutting through crowd noise.',
  },
  {
    label: 'Sci-fi',
    sample:
      'The interior hum of a spaceship corridor with distant computer beeps and a soft air vent hiss.',
  },
  {
    label: 'Fire',
    sample: 'A roaring campfire, embers crackling with occasional sharp pops.',
  },
  {
    label: 'Robot',
    sample:
      'Servo motors whirring as a mechanical arm extends, ending in a small pneumatic hiss.',
  },
  {
    label: 'Crowd',
    sample:
      'A stadium crowd erupting into cheers and applause, whistles cutting through the roar.',
  },
  {
    label: 'UI element',
    sample:
      'A minimal interface notification chime — short, clean and pleasant.',
  },
  {
    label: 'Human',
    sample:
      'Heavy panting after a sprint, sharp inhales and long shaky exhales.',
  },
  {
    label: 'Vehicle',
    sample:
      'A sports car accelerating past the camera, tires gripping wet asphalt as it dopplers away.',
  },
  {
    label: 'Water',
    sample:
      'Ocean waves breaking on a rocky shore with gulls calling in the distance.',
  },
  {
    label: 'Weather',
    sample:
      'A heavy thunderstorm — torrential rain with thunder rolling across the sky.',
  },
  {
    label: 'Bell',
    sample:
      'An old church bell tolling slowly, each strike ringing out with a long reverberant tail.',
  },
  {
    label: 'Ambience',
    sample:
      'Quiet forest ambience at dawn: distant birdsong and leaves rustling in a light breeze.',
  },
  {
    label: 'Boat',
    sample:
      'A wooden hull creaking as water laps against it and rigging knocks softly.',
  },
  {
    label: 'Laser',
    sample:
      'A sci-fi blaster firing rapid pulses, each shot tailing off into a bright electric whine.',
  },
  {
    label: 'Horror',
    sample:
      'An unsettling low drone with distant whispers and one sudden metallic scrape.',
  },
  {
    label: 'Cymbals',
    sample: 'An orchestral crash cymbal struck hard, shimmering as it decays.',
  },
  {
    label: 'Air',
    sample:
      'A sharp burst of compressed air hissing through a valve, then settling.',
  },
  {
    label: 'Footstep',
    sample:
      'Heavy boots on wet cobblestone, slow and deliberate, with small puddle splashes.',
  },
  {
    label: 'Office',
    sample:
      'An office printer warming up and feeding paper through with mechanical whirs and clicks.',
  },
  {
    label: 'Alarm',
    sample: 'A loud emergency klaxon blaring on repeat down a metal corridor.',
  },
  {
    label: 'Communication',
    sample:
      'Shortwave radio static with brief fragments of an intelligible voice breaking through.',
  },
  {
    label: 'Creature',
    sample: 'A low guttural growl building into a sharp, throat-tearing roar.',
  },
  {
    label: 'Devices',
    sample:
      'A vintage typewriter clacking out a line of text, ending with the carriage bell.',
  },
  {
    label: 'Electricity',
    sample:
      'A high-voltage arc snapping between contacts with crackling sparks.',
  },
  {
    label: 'Environment',
    sample:
      'A busy city street: distant traffic, footsteps on pavement and overlapping chatter.',
  },
  {
    label: 'Aircraft',
    sample:
      'A jet airliner taking off, engines roaring as it climbs and fades into the sky.',
  },
  {
    label: 'Bullet',
    sample:
      'A single rifle round whipping past the microphone and ricocheting off metal.',
  },
  {
    label: 'Gore',
    sample: 'A wet visceral squelch ending in a heavy dull thud.',
  },
  {
    label: 'Ice',
    sample:
      'Lake ice cracking under weight, splintering out in sharp fractures.',
  },
  {
    label: 'Leather',
    sample: 'A stiff leather jacket creaking as someone shifts their weight.',
  },
  {
    label: 'Machinery',
    sample:
      'Heavy industrial machinery starting up, gears grinding as they take load.',
  },
  {
    label: 'Mechanical Object',
    sample:
      'A clockwork mechanism ticking steadily, small metal gears meshing.',
  },
  {
    label: 'Misc',
    sample: 'An odd unidentifiable rattling clatter echoing in an empty room.',
  },
  {
    label: 'Motor',
    sample: 'A V8 engine revving hard twice, then settling into a lumpy idle.',
  },
  {
    label: 'Object',
    sample:
      'A glass bottle dropping onto a wooden floor and rolling away without breaking.',
  },
  {
    label: 'Percussion',
    sample:
      'A tribal hand-drum pattern with deep low toms and crisp claps on the offbeat.',
  },
  {
    label: 'Rope',
    sample:
      'Thick rope creaking under tension, then snapping taut with a hard crack.',
  },
  {
    label: 'Sport',
    sample:
      'A tennis racket striking the ball with a clean snap and a short crowd reaction.',
  },
  {
    label: 'Transport',
    sample:
      'A subway train pulling into a platform, brakes hissing as the doors slide open.',
  },
  {
    label: 'Vegetation',
    sample:
      'Tall grass rustling in a strong breeze with dry leaves crunching underfoot.',
  },
  {
    label: 'Voice',
    sample: 'A whispered voice murmuring softly in a small reverberant room.',
  },
  {
    label: 'Weapon',
    sample:
      'A sword drawn from its sheath in one metallic ring, then swung through the air.',
  },
  {
    label: 'Funny',
    sample:
      'A comedic slide whistle descending and landing on a soft cartoon pop.',
  },
  {
    label: 'Food & Drink',
    sample:
      'A carbonated drink fizzing as it pours over ice cubes clinking in a glass.',
  },
];

/**
 * Prompt Influence 首帧读数 = `0.30`(实测)。0 松 1 严,是 ElevenLabs
 * `prompt_influence` 的原生区间 —— 端点文案 `Loose` / `Strict` 也是实测。
 */
const PROMPT_INFLUENCE_DEFAULT = 0.3;

/**
 * `fal-ai/elevenlabs/sound-effects` 的 `text` 是 `maxLength: 450`(fal OpenAPI,
 * 的下场与 voice-clone 抄 5,000 一模一样:用户写到 600 字,**先扣分再 422**。
 *
 * 只做输入闸 —— 打满就打不进去了,不会先让人写完再退回来。
 */
const PROMPT_MAX_LENGTH = 450;

/* ------------------------------------------------------------------ *
 * 表单状态 ↔ 提交体
 * ------------------------------------------------------------------ */

/** 五个字段就是这一面的全部表单状态(胶囊那一屏是展示态,不进提交体)。 */
interface SoundEffectFormState {
  prompt: string;
  loop: boolean;
  autoDuration: boolean;
  duration: number;
  influence: number;
}

const DEFAULT_FORM_STATE: SoundEffectFormState = {
  prompt: '',
  loop: false,
  autoDuration: true,
  duration: DURATION_DEFAULT,
  influence: PROMPT_INFLUENCE_DEFAULT,
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const finiteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * 提交体 → 表单状态(`initialInput` 水合 / 句柄 `applyInput`)。
 *
 * 读的就是 `buildSubmitInput` 写出去的那几个键(= audio-forms 的 schema 键名):
 * `prompt` / `duration` / `toolParams.promptInfluence` / `toolParams.loop`。
 * 服务端注入的 `tool` 与任何认不出的键一律跳过 —— 提案是模型写的,里面可能有
 * 目录上没列的字段,水合不因此报错也不因此把面板带进未知状态。
 *
 * `duration` 有值 = 用户(或提案)定了长度,Auto 关掉、滑杆落到那个数;没有
 * = Auto(端点自己定长度,与提交时「Auto 不下发 duration」互为镜像)。数值钳在
 * 滑杆可达范围内:越界的值提交本来就会被服务端 zod 打回,面上不该画出一个
 * 拖不到的位置。
 */
function hydrateFormState(
  input: Record<string, unknown> | undefined
): SoundEffectFormState {
  const state = { ...DEFAULT_FORM_STATE };
  if (!input) return state;
  if (typeof input.prompt === 'string') state.prompt = input.prompt;
  if (finiteNumber(input.duration)) {
    state.autoDuration = false;
    state.duration = clamp(input.duration, DURATION_MIN, DURATION_MAX);
  }
  const params = input.toolParams;
  if (params && typeof params === 'object') {
    const { promptInfluence, loop } = params as Record<string, unknown>;
    if (finiteNumber(promptInfluence)) {
      state.influence = clamp(promptInfluence, 0, 1);
    }
    if (typeof loop === 'boolean') state.loop = loop;
  }
  return state;
}

/**
 * (那段注释一起搬过来了,别删):
 *
 * prompt 原样送。这里**曾经**是 `loop ? prompt + ' (seamless loop)' : prompt`
 * —— 因为我们接的 v1 端点没有 loop 字段,只能把开关翻译成一句提示词尾巴。
 * `eleven_text_to_sound_v2` 说的就是它)之后,**v2 有真正的 `loop: boolean`**,
 * 于是它回到 toolParams 里当参数走。两者不是一回事:拼提示词是让模型
 * 「听起来像循环」,真参数是端点把首尾对齐成可无缝拼接的素材。
 *
 * Auto 打开时**不下发** duration —— 端点这一位可空,空 = 由它自己定长度,这正是
 * Auto 的语义。给一个数反而是替用户做了决定。
 */
function buildSubmitInput(state: SoundEffectFormState): AudioSubmitInput {
  return {
    prompt: state.prompt,
    ...(state.autoDuration ? {} : { duration: state.duration }),
    toolParams: { promptInfluence: state.influence, loop: state.loop },
  };
}

/* ------------------------------------------------------------------ *
 * 面板
 * ------------------------------------------------------------------ */

/** 宿主可拿到的面板句柄:按提交体形状整体重灌(与 `initialInput` 同一条映射)。 */
export interface SoundEffectFormPanelHandle {
  applyInput: (input: Record<string, unknown>) => void;
}

export interface SoundEffectFormPanelProps {
  onDraftChange?: (draft: StudioFormDraft) => void;
  tool: AudioToolConfig; // audioToolBySlug('create-sound-effect')
  /**
   * registry 投影;null = 这一面未上架(Generate 置灰 + 一句说明)。与
   * /suite/create-sound-effect 页 RSC 注入的是**同一份**(`loadAudioToolModel`),
   * 价签与内核实扣同源 —— 聊天宿主也从那条取,别在客户端另抄一个数。
   */
  model: AudioToolModel | null;
  /**
   * 提案 formId 的模型段。这一面没有模型行、只有 `model` 那一条,所以它**不能
   * 切模型**:只在 `model` 缺席时给 formId 兜段(那时按钮本来就是灰的)。
   */
  initialModelSlug?: string;
  /** 提案的表单值(= 这一面的提交体形状,`AudioSubmitInput`);面板据此水合字段。 */
  initialInput?: Record<string, unknown>;
  /**
   * 面板拼出提交体后交给宿主,**不自己 POST**;宿主返回 false 表示失败、面板保持
   * 打开。`input` 就是工作台一直传给 `generation.submit` 的那份 `AudioSubmitInput`
   * (可赋给 `Record<string, unknown>`,聊天宿主原样放进 PATCH body 即可)。
   */
  onSubmit: (
    input: AudioSubmitInput,
    meta: { formId: string; credits: number }
  ) => Promise<boolean>;
  onClose: () => void;
  /** 底部主钮文案(缺省 `Generate`);报价由面板自己算并渲染 `✦N`。 */
  submitLabel?: string;
  /** 'chat' = 顶栏 h2 + ✕、不渲染返回钮与 dock;'workbench' = 工作台原行为。 */
  mode: 'chat' | 'workbench';
  /**
   * 浮层(这一面只有 Expand 全屏编辑器)的宿主:'right' = portal 进
   * `overlayContainer`;'self'(缺省)= 挂在面板自身的 relative 根上。
   * 悬停帮助气泡(InfoHoverTip)自己 portal 到 body,不归这里管。
   */
  overlayHost?: 'right' | 'self';
  overlayContainer?: HTMLElement | null;
  panelRef?: Ref<SoundEffectFormPanelHandle>;

  // —— 以下是工作台宿主的加法(可选;聊天宿主一个都不必传)——

  /** 宿主映射好的提交错误文案(`useAudioGeneration().submitError`);null = 无错。 */
  submitError?: string | null;
  /**
   * 宿主侧的在途态(`useAudioGeneration().submitting`)。面板自己也记一份
   * (包着 `onSubmit` 的那段 await),两者取或:失败格的「重来一次」是宿主直接
   * 调 `generation.submit`、不经过面板,那一程主钮同样要灰成 `Generating…` ——
   * 与抽取前 `generation.submitting` 直接驱动按钮时一样。
   */
  submitting?: boolean;
}

/**
 * Create Sound Effects 的表单面板。两个宿主见文件头注;`mode` 只切顶栏与 dock,
 */
export function SoundEffectFormPanel({
  tool,
  model,
  initialModelSlug,
  initialInput,
  onDraftChange,
  onSubmit,
  onClose,
  submitLabel = 'Generate',
  mode,
  overlayHost = 'self',
  overlayContainer = null,
  panelRef,
  submitError = null,
  submitting: hostSubmitting = false,
}: SoundEffectFormPanelProps): ReactElement {
  const formCopy = useSharedFormCopy();
  const isWorkbench = mode === 'workbench';

  /* 首帧就按提案水合(lazy initializer),不走「先默认再 effect 覆盖」的两帧。 */
  const [initial] = useState(() => hydrateFormState(initialInput));
  const [prompt, setPrompt] = useState(initial.prompt);
  const [loop, setLoop] = useState(initial.loop);
  const [autoDuration, setAutoDuration] = useState(initial.autoDuration);
  const [duration, setDuration] = useState(initial.duration);
  const [influence, setInfluence] = useState(initial.influence);
  const [chips, setChips] = useState(() => PROMPT_PRESETS.slice(0, 4));

  const applyInput = (input: Record<string, unknown>) => {
    const next = hydrateFormState(input);
    setPrompt(next.prompt);
    setLoop(next.loop);
    setAutoDuration(next.autoDuration);
    setDuration(next.duration);
    setInfluence(next.influence);
  };
  useImperativeHandle(panelRef, () => ({ applyInput }));

  /*
   * 提交态:面板包着 `onSubmit` 记一份,再与宿主给的取或(理由见 props 注)。
   * 聊天宿主不传 `submitting`,那边就只有面板这一份。
   */
  const [localSubmitting, setLocalSubmitting] = useState(false);
  const submitting = localSubmitting || hostSubmitting;

  /*
   * `ready` = 这一面上架了(registry 投到了模型)。抽取前是 hook 的
   * `opts.modelSlug !== null`,而 modelSlug 就是 `model?.slug ?? null` ——
   * 同一件事。查不到模型时按钮禁用 + 一句说明,宁可不能点,也不做必失败的提交。
   */
  const ready = model !== null;
  const credits = model?.credits ?? tool.credits;
  const formId = creationFormId(
    tool.slug,
    model?.slug ?? initialModelSlug ?? tool.defaultModel
  );

  /**
   * `es.find(p => p.prompt.trim() === prompt.trim())?.title`),不是记「上次点了谁」
   * —— 用户改一个字高亮就该灭。
   */
  const activeChip = PROMPT_PRESETS.find(
    (preset) => preset.sample.trim() === prompt.trim()
  )?.label;
  const canGenerate = prompt.trim().length > 0 && ready && !submitting;

  /**
   * 这一面的 prompt 是一句对单个音效的描述,两句描述叠在一起模型只会两头都不像;
   * 而且「追加」会让上面那颗按内容判定的高亮永远点不亮。
   */
  const applyTemplate = (label: string) => {
    const picked = chips.find((chip) => chip.label === label);
    if (picked) setPrompt(picked.sample);
  };

  /**
   * Prompt 卡头右端那颗钮是「Expand 全屏编辑」(2026-09-01 批⑥证伪返工:
   * 此前做成了「复制描述」,图标还是 Maximize 被抓断第三条箭头 path 的残件)。
   * 点击打开 fields.tsx 的 PromptExpandDialog,双向绑定同一个 prompt state。
   */
  const [expandOpen, setExpandOpen] = useState(false);

  useFormDraftPublisher(
    onDraftChange && model
      ? {
          formId,
          values: buildSubmitInput({
            prompt,
            loop,
            autoDuration,
            duration,
            influence,
          }),
        }
      : null,
    onDraftChange
  );

  const handleGenerate = async () => {
    if (!canGenerate) return;
    setLocalSubmitting(true);
    try {
      await onSubmit(
        buildSubmitInput({ prompt, loop, autoDuration, duration, influence }),
        { formId, credits }
      );
    } finally {
      /* 成功时聊天宿主会把面板整个卸掉;没卸(工作台 / 宿主拒了)就回到可点态。 */
      setLocalSubmitting(false);
    }
  };

  /*
   * 浮层落点。'right' + 容器已挂上 → portal 过去;否则落在面板自身。这一面唯一的
   * 浮层是 Expand 全屏编辑器(fixed 全屏遮罩),portal 与否视觉无差,只决定它在
   * DOM 树上归谁 —— 工作台宿主不传 overlayHost,DOM 与抽取前一致。
   */
  const mountOverlays = (node: ReactElement) =>
    overlayHost === 'right' && overlayContainer
      ? createPortal(node, overlayContainer)
      : node;

  return (
    <div
      data-testid="sound-effect-form-panel"
      data-mode={mode}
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
         * 的圆形 ✕;没有返回钮(这不是一个页面)、没有 ⓘ。类串与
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
          就收缩不到内容以下,overflow-y-auto 形同虚设,左列被内容撑破。 */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/*
         * min-h-full 是给粘底 Generate 条撑参照系的:sticky 只在自己父盒的
         * 范围里粘,表单短于一屏时父盒也得铺满滚动视口,否则按钮会浮在半空。
         * onSubmit 拦一道是保险 —— 表单里没有 submit 钮,但任何一次隐式提交
         * 都会把页面 GET 走,本地 state 全丢。
         */}
        <form
          onSubmit={(event) => event.preventDefault()}
          className="flex min-h-full flex-col px-2 pb-0"
        >
          {/* 字段列的 gap / 内距在 md 上各宽一档(实测 8→12、6→8),不是
              笔误也不是可以统一的两个数。 */}
          <div className="flex flex-1 flex-col gap-[8px] px-[6px] md:gap-[12px] md:px-[8px]">
            {/* Prompt 卡的内容是下沉输入框,自己就贴边 —— bodyClassName 必须
                显式清空,否则会多出一圈 12px。 */}
            <SectionCard
              title={formCopy('Describe the sound')}
              titleTrailing={
                /* Hover tip; whitespace-pre-line keeps the line breaks and bullets. */
                <InfoHoverTip label={formCopy('Prompting tips')}>
                  {formCopy(
                    'Name the source, the space and the texture of the sound. For example:\n• "Rain drumming on a tin roof"\n• "Footsteps on fresh snow"\n• "A kettle starting to whistle"'
                  )}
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
              className="flex-1"
              bodyClassName=""
            >
              <SoundPromptBox
                value={prompt}
                onChange={setPrompt}
                // and fizzing"`)。我们原来那句「Enter your sound effect
                // prompt...」是通用占位,示范不出「要写得多具体」。
                placeholder={formCopy('A wooden door creaking open slowly in an empty hall')}
              />
            </SectionCard>

            <TemplateChips
              items={chips.map((chip) => ({
                label: chip.label,
                icon: <EqualizerIcon />,
              }))}
              activeLabel={activeChip}
              onPick={applyTemplate}
              onShuffle={() => setChips(pickChipBatch(PROMPT_PRESETS))}
            />

            {/* Loop 行:与姊妹面的「Audio Model」行同一张皮,只是右端换成开关。
                `toggle` 档必须是 <div> —— 开关本身是 <button>,套在按钮里是非法
                嵌套,浏览器会把 DOM 拆开,点击行为随之乱掉。 */}
            <ModelRow
              caption={formCopy('Loop')}
              value={loop ? 'On' : 'Off'}
              icon={<AudioBarsIcon size={20} />}
              variant="toggle"

              onClick={() => setLoop((prev) => !prev)}
              trailing={
                <Switch
                  checked={loop}
                  onChange={setLoop}
                  label={formCopy('Loop the generated sound')}
                />
              }
            />

            <SectionCard
              title={formCopy('Sound Control')}
              badge="Optional"
              bodyClassName="px-[12px] pb-[12px] flex flex-col gap-4"
            >
              {/* Duration:标题行右端是 `Auto` + 开关(实测首帧 Auto 是开的,
                  所以快照里没有滑杆)。关掉后露出时长滑杆,读数顶掉 `Auto`
                  那个 11px 槽 —— 这一段是推断,见 DURATION_* 的说明。 */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[14px] font-medium text-white">
                      {formCopy('Duration')}
                    </span>
                    {/*
                      它写着 `Credit cost scales with duration.`,而我们这一面
                      是按次计价(audio-forms 的 estimateCredits 返回
                      model.credits,与时长无关)—— 抄下来就是一句假话。
                    */}
                    <InfoHoverTip label={formCopy('Info')}>
                      {formCopy(
                        'How long the sound lasts. Keep it short for single hits such as a door knock, longer for background sound such as rain. Auto lets the model decide.'
                      )}
                    </InfoHoverTip>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-white tabular-nums">
                      {formCopy(
                        autoDuration ? 'Auto' : `${duration.toFixed(1)}s`
                      )}
                    </span>
                    <Switch
                      checked={autoDuration}
                      onChange={setAutoDuration}
                      label={formCopy('Auto duration')}
                    />
                  </div>
                </div>
                {autoDuration ? null : (
                  <DurationTrack value={duration} onChange={setDuration} />
                )}
              </div>

              {/* 这一面是 stacked 档:端点说明掉到框外一行,读数跟着提亮成白色
                  (voice-over 那面才是 inset)。 */}
              <SliderRow
                title={formCopy('Prompt Influence')}
                value={influence}
                min={0}
                max={1}
                minLabel="Loose"
                maxLabel="Strict"
                variant="stacked"

                step={0.05}
                onChange={setInfluence}
                // 帮助点已换形为悬停气泡(onInfo → infoTip,批⑥),这处
                // 调用当时漏改,是全仓唯一一处 —— 2026-09-01 批④ i3 顺手
                // 补上,免得链上 typecheck 红着交接。
                infoTip="How closely the result follows your description. Higher values stay literal; lower values allow more variation between takes."
              />
            </SectionCard>
          </div>

          {/*
           * Generate 计算样式就是 `opacity: 0.5`(它的 `disabled:opacity-50`
           * 生效了),因为快照里描述是空的。
           */}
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
            disabled={!canGenerate}
            label={formCopy(submitting ? 'Generating…' : submitLabel)}
            onClick={() => void handleGenerate()}
          />
        </form>
      </div>

      {/* Expand 钮的目标形态(fixed 全屏遮罩);上限与面内输入框同一道
          450 字端点包络,全屏态不能放进面内打不进的字。 */}
      {mountOverlays(
        <PromptExpandDialog
          open={expandOpen}
          title={formCopy('Describe the sound')}
          value={prompt}
          placeholder={formCopy('A wooden door creaking open slowly in an empty hall')}
          maxLength={PROMPT_MAX_LENGTH}
          onChange={setPrompt}
          onClose={() => setExpandOpen(false)}
        />
      )}

      {isWorkbench ? <SuiteDock active="audio" /> : null}
    </div>
  );
}
