'use client';

/**
 * Agent Ori 的生成确认卡(批④;批⑦改成确认后「卡体 + View」)。
 *
 * agent 只**提议**一次表单提交,人点了确认才真下单 —— 这张卡就是那道闸。
 * type=generation_summary):标题行 → 参数芯片行(超 4 格折成 `…` + ⓘ)→
 * 参考图缩略图行 → 可展开的 prompt 段 → `Change settings` + 粉色主钮。
 *
 * ## 三条钱上的纪律(都是仓库里栽过的)
 *
 * 1. **卡上写多少就扣多少**。点确认时把用户屏幕上看到的那个数
 *    (`quotedCredits`)原样回给服务端,服务端重算后不一致就**不下单**、
 *    回 `price_changed` 带新价。拿到新价这里只把它显示出来并要求**再点一次**
 *    —— 自动按新价补提交等于用户没同意就扣了别的钱。
 * 2. **不许连点两次**。守卫用 ref 不用 state:state 要等下一次渲染才生效,
 *    ref 在同一个事件回调里立刻挡住第二发。服务端那边还有
 *    `uq(ori_generation.proposal_id)` 兜底,两层都不能省 —— 这是双扣费。
 * 3. **点了没反应的钮不摆**。`Change settings` / `View` 都要宿主接线才有去处
 *    (见下),没接上就渲染成 disabled 并写清原因,而不是画一颗点下去什么
 *    都不发生的钮。
 *
 * (`Create image` / `Create 4 images` / `Create with changes`),agent 接一句,
 * 产物以缩略图砖出现,进度去右栏」。批④ 曾把追单画在卡里(那时没有右栏);
 * 批⑥ 有了右栏在途格、批⑤ 有了砖,这一批把 Ask 模式的确认收敛到那两样
 * 已有的机制上:服务端确认后先落 `generation_starting`(砖)再落
 * `generation_submitted`,卡这边只剩「变成已提交态」这一件事。
 *
 * 所以这张卡**不再订阅 job**:砖(ori-generation-tile.tsx)与右栏各有一路,
 * 卡再开一路就是同一 jobId 的第三条 SSE。`View` 在途时置灰的依据是壳的在途
 * 表(`bridge.inFlightJobIds`),不是卡自己看首帧。
 *
 * 确认成功后本卡立刻**本地**切成已提交态:`useAgentChat` 只在回合进行中拉
 * 快照,而确认发生在回合之外 —— 不自己切,用户点完确认要等回执气泡那一
 * 回合把事件拉回来才看得见卡变了。事件到达后消息列把同 proposalId 的
 * summary 画成已提交态(`submitted` prop),与本地态是同一份卡身,无跳变。
 *
 * ## `Change settings`
 *
 * 点它由宿主决定去处(图片面 = 聊天列上盖表单面板;其它媒体 = 带参跳该工具
 * 页),卡只喊 `bridge.onChangeSettings`。**没接上时置灰**:摆一颗点了没反应
 * 的钮比不摆更糟,用户会以为是自己操作错了。
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import Link from 'next/link';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import {
  AudioLines,
  ChevronDown,
  Clapperboard,
  Globe,
  ImageIcon,
  ImageOff,
  Info,
  Loader2,
  type LucideIcon,
} from 'lucide-react';
import { z } from 'zod';

import { ModelBrandGlyph } from '@/shared/blocks/image-suite/provider-icons';
import { ReferencePreviewLightbox } from '@/shared/blocks/image-suite/reference-preview-lightbox';
import { EnhanceIcon } from '@/shared/blocks/image-suite/suite-icons';
import type { OriGenerationBridge } from '@/shared/blocks/ori/ori-generation-tile';
import { useAppContext } from '@/shared/contexts/app';
import type {
  OriConfirmInput,
  OriGenerationMediaType,
  OriGenerationParam,
  OriGenerationSubmittedBlock,
  OriGenerationSummaryBlock,
} from '@/shared/contracts/ori';
import { showcaseMediaUrl } from '@/shared/lib/demo-media';

/* ------------------------------------------------------------------ *
 * 常量
 * ------------------------------------------------------------------ */

/**
 * 媒体类型的图标与量词。
 *
 * 写成 `Record<OriGenerationMediaType, …>` 而不是「查不到就回落」:契约那边
 * 加一种产物时这里**编译期**红,而不是线上安静地出一颗没图标、主钮写
 * 「Create undefineds」的卡。
 */
const MEDIA: Record<
  OriGenerationMediaType,
  { icon: LucideIcon; noun: string; plural: string }
> = {
  image: { icon: ImageIcon, noun: 'image', plural: 'images' },
  video: { icon: Clapperboard, noun: 'video', plural: 'videos' },
  audio: { icon: AudioLines, noun: 'audio track', plural: 'audio tracks' },
  world: { icon: Globe, noun: 'world', plural: 'worlds' },
};

/**
 * 芯片行最多显示几格(含打头的模型名),多出来的折进 ⓘ。
 *
 * aria 写着 "Show 1 more generation parameter"),而定值不会有测量态先渲染
 * 再回跳的闪动。行宽被长模型名挤掉的情况由下面 min-w-0 + truncate 兜住。
 */
const MAX_CHIPS = 4;

/** 参考图行最多摆几格;超了最后一格盖成 `+N`(N 含被盖住的那一张)。 */
const MAX_REF_THUMBS = 5;

const COLLAPSED_PROMPT_MAX = 60;

/**
 * 收起态的底部渐隐 —— 用 mask 不用「一层同色渐变盖上去」。
 *
 * `bg-white/[0.04]` 叠在卡底上的**合成色**,写不出一个准确的字面量,猜近似值
 * 就是一条肉眼可见的横带。mask 与背景无关,永远对(消息列的长气泡同款)。
 */
const PROMPT_FADE_MASK =
  'linear-gradient(to bottom, #000 72%, transparent 100%)';

const VIEW_BUTTON_CLASS =
  'flex h-10 w-full cursor-pointer items-center justify-center rounded-full bg-[linear-gradient(180deg,rgba(214,225,255,0.25),rgba(214,225,255,0.1))] px-4 text-[13px] leading-5 font-semibold text-[#edeef0] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100';

/* ------------------------------------------------------------------ *
 * confirm 端点的应答解析
 * ------------------------------------------------------------------ */

/**
 * 成功信封。`credits` 是**服务端真正下单时算出来的**价,可能与卡上不同
 * (重算一致才会走到这里,所以正常就等于卡上那个数;给了就以它为准)。
 * `resumeText` 是回执气泡的正文(批⑦服务端给);旧服务端没有这个字段时
 * 客户端按媒体类型与件数自己拼同一句 —— 两边的词表是同一份。
 */
const ConfirmOk = z.object({
  success: z.literal(true),
  data: z.object({
    jobId: z.string().min(1),
    credits: z.number().int().nonnegative().optional(),
    resumeText: z.string().min(1).max(120).optional(),
  }),
});

/**
 * 失败信封 —— 刻意收得很松。
 *
 * `price_changed` **不在** `ErrorCode` 词表里(那张表是内核的 wire 词表,
 * 不该为一个 UI 交互扩容),所以服务端多半把它塞进 `error.details`。这里
 * 三种写法都认,认不出新价就退回「按服务端原话报错」而不是编一个数字。
 */
const ConfirmErr = z.object({
  success: z.literal(false),
  error: z
    .object({
      code: z.string().optional(),
      message: z.string().optional(),
      details: z.unknown().optional(),
    })
    .optional(),
});

type ConfirmOutcome =
  | { kind: 'ok'; jobId: string; credits?: number; resumeText?: string }
  /** 服务端重算后价变了 —— 带新价,要用户再确认一次。 */
  | { kind: 'price_changed'; credits: number }
  | { kind: 'insufficient_credits' }
  | { kind: 'error'; message: string };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

/** 从 details 里挑第一个像「新报价」的整数;一个都没有就返回 null。 */
function repricedFrom(details: unknown): number | null {
  const bag = asRecord(details);
  for (const key of ['credits', 'newCredits', 'currentCredits', 'quote']) {
    const value = bag[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      return Math.round(value);
    }
  }
  return null;
}

function readConfirm(payload: unknown): ConfirmOutcome {
  const ok = ConfirmOk.safeParse(payload);
  if (ok.success) {
    return {
      kind: 'ok',
      jobId: ok.data.data.jobId,
      credits: ok.data.data.credits,
      resumeText: ok.data.data.resumeText,
    };
  }

  const err = ConfirmErr.safeParse(payload);
  const code = err.success ? (err.data.error?.code ?? '') : '';
  const details = err.success ? err.data.error?.details : undefined;
  const bag = asRecord(details);
  const reason =
    typeof bag.reason === 'string'
      ? bag.reason
      : typeof bag.code === 'string'
        ? bag.code
        : '';

  if (code === 'price_changed' || reason === 'price_changed') {
    const credits = repricedFrom(details);
    if (credits !== null) return { kind: 'price_changed', credits };
  }
  if (code === 'insufficient_credits') return { kind: 'insufficient_credits' };

  /*
   * 服务端原话优先于我们的兜底句:确认这一步能失败的原因很杂(会话不属于
   * 你 / 提案已过期 / 表单校验没过 / 模型下架),编一句「请重试」会让用户
   * 对着一个永远不会成功的按钮反复点。
   */
  const message = err.success ? err.data.error?.message : undefined;
  return {
    kind: 'error',
    message:
      typeof message === 'string' && message.trim().length > 0
        ? message
        : "Couldn't start this generation. Try again in a moment.",
  };
}

/* ------------------------------------------------------------------ *
 * 局部件
 * ------------------------------------------------------------------ */

function ChipDivider(): ReactElement {
  return (
    <span
      aria-hidden="true"
      className="mx-1.5 h-2.5 w-px shrink-0 bg-white/[0.14]"
    />
  );
}

/**
 * 参数芯片行:`模型名 | 9:16 | 720p | 5s | … ⓘ`。
 *
 * 打头那格(模型名)是唯一 `min-w-0` 可收缩的:模型名长短不可控,让它
 * truncate 比让后面的比例/时长被 `overflow-hidden` 静默裁掉强 —— 后者是
 * 「参数安静少几项」,与浮层被祖先裁那族是同一种查不出来的 bug。
 */
function ParamChips({
  model,
  parameters,
}: {
  model: string;
  parameters: OriGenerationParam[];
}): ReactElement {
  const chips: OriGenerationParam[] = [
    { label: 'Model', value: model },
    ...parameters,
  ];
  const folded = chips.length > MAX_CHIPS;
  const visible = folded ? chips.slice(0, MAX_CHIPS) : chips;
  const hidden = chips.slice(visible.length);

  return (
    <dl className="flex h-10 items-center overflow-hidden rounded-[12px] border border-[rgba(214,225,255,0.02)] bg-[rgba(214,225,255,0.04)] px-3">
      <div className="flex min-w-0 flex-1 items-center overflow-hidden">
        {visible.map((chip, index) => (
          <div
            key={`${chip.label}:${index}`}
            className={`flex items-center text-[13px] leading-5 font-medium ${
              index === 0 ? 'min-w-0' : 'flex-none'
            }`}
          >
            {index > 0 ? <ChipDivider /> : null}
            <dt className="sr-only">{chip.label}</dt>
            <dd className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[#edeef0]">
              {index === 0 ? (
                <ModelBrandGlyph
                  slug={model.toLowerCase().replaceAll(' ', '-')}
                  className="size-3.5 shrink-0"
                />
              ) : null}
              <span className="truncate">{chip.value}</span>
            </dd>
          </div>
        ))}

        {hidden.length > 0 ? (
          <div className="flex shrink-0 items-center">
            <ChipDivider />
            <dt className="sr-only">More parameters</dt>
            <dd className="shrink-0 text-[13px] leading-5 font-medium whitespace-nowrap text-[#edeef0]">
              …
            </dd>
            {/*
              Radix 的 Content 走 Portal —— 卡片外壳是 overflow-hidden、芯片行
              自己也是,不出 Portal 的浮层会被整块裁掉(本仓已栽过三次)。
            */}
            <TooltipPrimitive.Provider delayDuration={120}>
              <TooltipPrimitive.Root>
                <TooltipPrimitive.Trigger asChild>
                  <button
                    type="button"
                    aria-label={`Show ${hidden.length} more generation parameter${
                      hidden.length === 1 ? '' : 's'
                    }`}
                    className="ml-2.5 flex size-3.5 shrink-0 cursor-help items-center justify-center rounded-full text-[#8a9095] transition-colors outline-none hover:text-[#edeef0] focus-visible:text-[#edeef0]"
                  >
                    <Info size={14} />
                  </button>
                </TooltipPrimitive.Trigger>
                <TooltipPrimitive.Portal>
                  <TooltipPrimitive.Content
                    side="top"
                    align="end"
                    sideOffset={6}
                    className="z-50 max-w-[240px] rounded-[10px] border border-white/[0.08] bg-[#1b1d1f] px-2.5 py-2 shadow-[0_10px_30px_rgba(0,0,0,0.5)]"
                  >
                    <ul className="flex flex-col gap-0.5 text-[12px] leading-[18px]">
                      {hidden.map((chip, index) => (
                        <li key={`${chip.label}:${index}`}>
                          <span className="text-[#8a9095]">{chip.label}: </span>
                          <span className="text-[#edeef0]">{chip.value}</span>
                        </li>
                      ))}
                    </ul>
                  </TooltipPrimitive.Content>
                </TooltipPrimitive.Portal>
              </TooltipPrimitive.Root>
            </TooltipPrimitive.Provider>
          </div>
        ) : null}
      </div>
    </dl>
  );
}

/** 参考图缩略图(44px 方,点开原图)。坏图退成图标砖,不留一张破图。 */
function ReferenceThumb({
  url,
  overlay,
  onPreview,
  index,
}: {
  url: string;
  index: number;
  onPreview: () => void;
  /** 非空 = 这一格被盖成「还有 N 张」。 */
  overlay?: string;
}): ReactElement {
  const [broken, setBroken] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Preview reference image ${index + 1}`}
      onClick={onPreview}
      className="relative flex size-[44px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[8px] border border-white/[0.06] bg-white/[0.04] transition-opacity hover:opacity-85"
    >
      {broken ? (
        <ImageOff size={14} className="text-[#8a9095]" aria-hidden="true" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt="Reference"
          onError={() => setBroken(true)}
          className="size-full object-cover"
        />
      )}
      {overlay ? (
        <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-[12px] font-semibold text-white">
          {overlay}
        </span>
      ) : null}
    </button>
  );
}

function ReferenceStrip({ urls }: { urls: string[] }): ReactElement | null {
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  if (urls.length === 0) return null;
  const shown = urls.slice(0, MAX_REF_THUMBS);
  /* 盖住的那一格自己也算进去:摆 5 格、共 8 张 → 最后一格写 +4。 */
  const overflow = urls.length - MAX_REF_THUMBS + 1;
  return (
    <div className="flex gap-1 overflow-hidden">
      <ReferencePreviewLightbox
        fullScreen
        refs={urls}
        index={previewIndex}
        onIndexChange={setPreviewIndex}
      />
      {shown.map((url, index) => (
        <ReferenceThumb
          key={`${url}:${index}`}
          url={url}
          index={index}
          onPreview={() => setPreviewIndex(index)}
          overlay={
            overflow > 1 && index === shown.length - 1
              ? `+${overflow}`
              : undefined
          }
        />
      ))}
    </div>
  );
}

/** prompt 段:收起 3 行带底部渐隐,一颗圆钮展开/收起。 */
function PromptBlock({ text }: { text: string }): ReactElement {
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  /*
   * 「长到该给展开钮了没有」只能量不能猜:同样 200 字符,一行 CJK 与一行英文
   * 差着一倍行数,卡宽还随左栏拖宽变。量的就是被 max-height 裁着的那个元素
   * 本身 —— scrollHeight 给的是内容全高,不受裁剪影响(消息列同款)。
   */
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => {
      /* 4px 容差:行高取整会让「刚好三行」的 prompt 多出零点几像素。 */
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOverflowing(el.scrollHeight > COLLAPSED_PROMPT_MAX + 4);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);

  const collapsed = overflowing && !expanded;

  return (
    <div className="flex flex-col items-center gap-0.5">
      <div
        ref={bodyRef}
        style={
          collapsed
            ? {
                maxHeight: COLLAPSED_PROMPT_MAX,
                overflow: 'hidden',
                maskImage: PROMPT_FADE_MASK,
                WebkitMaskImage: PROMPT_FADE_MASK,
              }
            : undefined
        }
        className="w-full px-0.5 pb-1 text-[13px] leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap text-[#edeef0]"
      >
        {text}
      </div>
      {overflowing ? (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-label={expanded ? 'Collapse prompt' : 'Expand prompt'}
          aria-expanded={expanded}
          className="flex h-6 w-8 cursor-pointer items-center justify-center rounded-[18px] text-[#b0b4ba] transition-colors outline-none hover:bg-white/[0.06] hover:text-white"
        >
          <ChevronDown
            size={14}
            className={`transition-transform duration-200 ${
              expanded ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>
      ) : null}
    </div>
  );
}

/** 回执气泡的正文(与服务端 `resumeText` 同一词表;旧服务端不给时的兜底)。 */
function resumeTextFor(
  mediaType: OriGenerationMediaType,
  outputCount: number
): string {
  const media = MEDIA[mediaType];
  return outputCount > 1
    ? `Create ${outputCount} ${media.plural}`
    : `Create ${media.noun}`;
}

/** 卡身:标题行 → 参数芯片行 → 参考图 + prompt 框。确认前后共用同一份。 */
function CardBody({
  title,
  mediaType,
  model,
  parameters,
  prompt,
  referenceUrls,
}: {
  title: string;
  mediaType: OriGenerationMediaType;
  model: string;
  parameters: OriGenerationParam[];
  prompt: string;
  referenceUrls: string[];
}): ReactElement {
  const Icon = MEDIA[mediaType].icon;
  return (
    <div className="overflow-hidden rounded-[16px] border border-[rgba(214,225,255,0.02)] bg-[#1b1d1f] shadow-[inset_0_1px_0_rgba(221,234,248,0.08)]">
      <div className="flex items-center gap-1.5 p-3">
        <span className="flex size-6 shrink-0 items-center justify-center text-[#ff80df]">
          {mediaType === 'video' ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={showcaseMediaUrl('suite/presets/ori/generation-video.webp') ?? ''}
              width={24}
              height={24}
              alt=""
              className="size-6 object-contain"
            />
          ) : (
            <Icon size={17} aria-hidden="true" />
          )}
        </span>
        <h3 className="font-display min-w-0 truncate bg-gradient-to-r from-[#ffeefc] to-[#ff80df] bg-clip-text text-[15px] leading-[18px] font-bold tracking-[-0.12px] text-transparent">
          {title}
        </h3>
      </div>

      <div className="flex flex-col gap-0.5 px-1.5 pb-1.5">
        <ParamChips model={model} parameters={parameters} />
        {/* 既没参考图也没 prompt(纯参数的活,比如 upscale)就不摆这个框 ——
            一个空的圆角边框看起来像组件没加载出来。 */}
        {prompt || referenceUrls.length > 0 ? (
          <div className="flex flex-col gap-1.5 rounded-[12px] border border-[rgba(214,225,255,0.02)] bg-[rgba(214,225,255,0.04)] px-2 pt-2 pb-1">
            <ReferenceStrip urls={referenceUrls} />
            {prompt ? <PromptBlock text={prompt} /> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 右栏 Current chat 里这一单还是在途格,点过去也只能看到转圈。壳没接
 * `onView`(右栏不存在的宿主)同样置灰,不摆一颗点了没反应的钮。
 */
function ViewRow({
  jobId,
  proposalId,
  bridge,
}: {
  jobId: string | null;
  proposalId: string;
  bridge?: OriGenerationBridge;
}): ReactElement {
  const inFlight =
    jobId !== null && (bridge?.inFlightJobIds?.has(jobId) ?? false);
  const wired = Boolean(bridge?.onView);
  return (
    <div className="flex items-stretch py-2">
      <button
        type="button"
        disabled={inFlight || !wired}
        title={
          inFlight
            ? 'Wait for the current task to finish'
            : wired
              ? undefined
              : 'Open the assets panel to find this generation.'
        }
        onClick={() => bridge?.onView?.(proposalId)}
        className={VIEW_BUTTON_CLASS}
      >
        View
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 导出件
 * ------------------------------------------------------------------ */

export function OriGenerationCard({
  block,
  sessionId,
  submitted,
  onSubmitted,
  bridge,
}: {
  block: OriGenerationSummaryBlock;
  sessionId: string;
  /**
   * 事件流里已有这张卡的 `generation_submitted`(批⑦:消息列不再丢掉已提交
   * 的 summary,改让它画成已提交态)。给了就不渲染确认钮 —— 那颗钮再点一次
   * 是资金级事故的入口。
   */
  submitted?: { jobId: string };
  /** 提交成功后通知消息列(它会拿到服务端补的 generation_submitted 事件)。 */
  onSubmitted?: (jobId: string) => void;
  /** 宿主回调与在途表,见 OriGenerationBridge。 */
  bridge?: OriGenerationBridge;
}): ReactElement {
  const { refreshCredits } = useAppContext();
  /** 本地确认成功后的 jobId;事件到达前靠它切成已提交态。 */
  const [localJobId, setLocalJobId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 服务端重算后的新价;非空 = 要用户看着新价**再点一次**。 */
  const [repriced, setRepriced] = useState<number | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'warn' | 'error';
    text: string;
    topUp?: boolean;
  } | null>(null);

  /* 连点守卫:state 要等下一次渲染才生效,ref 在同一个回调里立刻挡住第二发。 */
  const inFlightRef = useRef(false);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const media = MEDIA[block.mediaType];
  const quoted = repriced ?? block.credits;
  /* sessionId 缺席 = 宿主还没把它传下来。这时确认必然打不到端点,置灰说明
     原因,而不是摆一颗点下去只会 404 的钮。 */
  const wired = sessionId.length > 0;
  /*
   * 消息列给了 `submitted` 就是已提交态,哪怕它的 jobId 是空串(提交事件
   * payload 里 jobId 不成形时那边写的就是 '')—— 钮绝不能因为一个空串回来。
   */
  const isSubmitted = submitted !== undefined || localJobId !== null;
  const jobId = submitted ? submitted.jobId || null : localJobId;

  const confirm = async () => {
    if (inFlightRef.current || isSubmitted) return;
    inFlightRef.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const body: OriConfirmInput = { quotedCredits: quoted };
      const res = await fetch(
        `/api/ori/sessions/${encodeURIComponent(sessionId)}/proposals/${encodeURIComponent(
          block.proposalId
        )}/confirm`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      const payload: unknown = await res.json().catch(() => null);
      const outcome = readConfirm(payload);
      if (!aliveRef.current) return;

      if (outcome.kind === 'ok') {
        if (typeof outcome.credits === 'number') setRepriced(outcome.credits);
        setLocalJobId(outcome.jobId);
        /* 受理即预扣 —— 不刷顶栏芯片会一直显示旧余额。 */
        void refreshCredits?.();
        onSubmitted?.(outcome.jobId);
        /*
         * 右栏在途格只认「新鲜提交」:刚受理的 job 必然在飞,这是全链路里
         * 唯一不用看首帧就能断定的时刻。历史卡重挂不走这里,所以右栏不会为
         * 早已完成的 job 摆幽灵格。
         */
        bridge?.onSubmitted?.(outcome.jobId, block.mediaType);

        bridge?.onConfirmed?.({
          proposalId: block.proposalId,
          resumeText:
            outcome.resumeText ??
            resumeTextFor(block.mediaType, block.outputCount),
        });
        return;
      }
      if (outcome.kind === 'price_changed') {
        setRepriced(outcome.credits);
        setNotice({
          tone: 'warn',
          text: `The price changed to ${outcome.credits} credits — confirm again to run it.`,
        });
        return;
      }
      if (outcome.kind === 'insufficient_credits') {
        setNotice({
          tone: 'warn',
          text: 'Not enough credits for this run.',
          topUp: true,
        });
        return;
      }
      setNotice({ tone: 'error', text: outcome.message });
    } catch {
      if (aliveRef.current) {
        setNotice({
          tone: 'error',
          text: "Couldn't reach the server — try confirming again.",
        });
      }
    } finally {
      inFlightRef.current = false;
      if (aliveRef.current) setBusy(false);
    }
  };

  const body = (
    <CardBody
      title={block.title}
      mediaType={block.mediaType}
      model={block.model}
      parameters={block.parameters}
      prompt={block.prompt}
      referenceUrls={block.referenceUrls}
    />
  );

  /*
   * 已提交(本地刚确认 / 事件流里已有提交事件)→ 卡体 + `View`。与
   * OriGenerationSubmittedCard 是同一份形态,事件到达时用户看不到跳变。
   */
  if (isSubmitted) {
    return (
      <section className="flex w-full max-w-[360px] flex-col">
        {body}
        <ViewRow jobId={jobId} proposalId={block.proposalId} bridge={bridge} />
      </section>
    );
  }

  const buttonLabel =
    block.outputCount > 1
      ? `Create ${block.outputCount} ${media.plural}`
      : `Create ${media.noun}`;
  /* 「改设置」要宿主接线才有去处(图片面盖面板 / 其它媒体跳工具页)。 */
  const canChangeSettings = wired && Boolean(bridge?.onChangeSettings);

  return (
    <section className="flex w-full max-w-[360px] flex-col">
      {body}

      <div className="flex items-stretch gap-2 py-2">
        <button
          type="button"
          disabled={!canChangeSettings || busy}
          title={
            canChangeSettings
              ? undefined
              : 'Changing settings is not available here — ask Ori to adjust it instead.'
          }
          onClick={() =>
            bridge?.onChangeSettings?.({
              proposalId: block.proposalId,
              mediaType: block.mediaType,
              tool: block.tool,
              model: block.model,
            })
          }
          className="flex h-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[linear-gradient(180deg,rgba(214,225,255,0.25),rgba(214,225,255,0.1))] px-3 text-[12px] leading-4 font-semibold tracking-[0.05px] whitespace-nowrap text-[#edeef0] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100"
        >
          Change settings
        </button>

        <button
          type="button"
          onClick={() => void confirm()}
          disabled={busy || !wired}
          title={
            wired
              ? undefined
              : 'This chat is still loading — try again shortly.'
          }
          className="flex h-10 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full bg-[linear-gradient(180deg,#ff8cdc,#fb23c2)] px-2.5 text-[12px] leading-4 font-bold tracking-[0.05px] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60 disabled:saturate-50"
        >
          {busy ? (
            <>
              <Loader2 size={13} className="shrink-0 animate-spin" />
              <span className="truncate">Starting…</span>
            </>
          ) : (
            <>
              {/* 改价后不往标签里塞「new price」:钮宽固定,加尾巴只会被
                  truncate 吃掉,而「价变了」这件事下面那行已经写清楚了。 */}
              <span className="min-w-0 truncate">{buttonLabel}</span>
              <span className="flex shrink-0 items-center gap-0.5">
                <EnhanceIcon className="size-3.5" />
                {quoted}
              </span>
            </>
          )}
        </button>
      </div>

      {/*
        Auto 模式没能自动下单时(批⑤),服务端退回这张普通确认卡并把原因写在
        `autoPaused` 里。写在这一行是因为 agent 在 Auto 模式下的措辞是「我来做」
        —— 屏幕上却出现了一张要人点的卡,不解释的话用户不知道为什么突然被
        问。按钮照旧可点:确认端点会重算并把真正的 402 报回来(那时走上面的
        `notice`)。与 `notice` 分开渲染:一个是「为什么这张卡在这」,另一个是
        「你刚才点的那一下怎么了」,两句同时存在是合理的。
      */}
      {block.autoPaused ? (
        <p
          role="status"
          className="max-w-[360px] pb-1 text-[12px] leading-[18px] text-[#f2b53c]"
        >
          {block.autoPaused.reason === 'insufficient_credits' ? (
            <>
              Paused — top up to continue.{' '}
              <Link
                href="/pricing"
                className="font-medium text-[#fb23c2] underline underline-offset-2 hover:text-[#ff80df]"
              >
                Top up
              </Link>{' '}
              Or confirm to try anyway.
            </>
          ) : block.autoPaused.reason === 'over_limit' ? (
            <>
              Over the{' '}
              {typeof block.autoPaused.limit === 'number'
                ? `${block.autoPaused.limit} credit auto limit`
                : 'auto limit'}{' '}
              — confirm to run it.
            </>
          ) : (
            <>
              Couldn&apos;t start this automatically
              {block.autoPaused.message ? `: ${block.autoPaused.message}` : ''}.
              Confirm to try again.
            </>
          )}
        </p>
      ) : null}

      {notice ? (
        <p
          /* 真失败要打断读屏,改价/余额只是要被读到 —— 两种急迫程度不同。 */
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className={`max-w-[360px] pb-1 text-[12px] leading-[18px] ${
            notice.tone === 'warn' ? 'text-[#f2b53c]' : 'text-[#ff7a8a]'
          }`}
        >
          {notice.text}
          {notice.topUp ? (
            <>
              {' '}
              <Link
                href="/pricing"
                className="font-medium text-[#fb23c2] underline underline-offset-2 hover:text-[#ff80df]"
              >
                Top up
              </Link>{' '}
              and confirm again.
            </>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}

/**
 * 只有提交事件、没有对应 summary 的兜底(历史流里 summary 那条 payload 坏了,
 * 或旧版服务端没落砖也没留 summary)。画成同一份已提交态:精简卡身
 * (标题 + 价)+ `View` —— 提交事件里没有参数芯片与 prompt,不编。
 */
export function OriGenerationSubmittedCard({
  block,
  bridge,
}: {
  block: OriGenerationSubmittedBlock;
  bridge?: OriGenerationBridge;
}): ReactElement {
  const Icon = MEDIA[block.mediaType].icon;
  return (
    <section className="flex w-full max-w-[360px] flex-col">
      <div className="overflow-hidden rounded-[16px] border border-white/[0.06] bg-[#101112] shadow-[inset_0_1px_0_rgba(221,234,248,0.08)]">
        <div className="flex items-center gap-1.5 p-3">
          <span className="flex size-6 shrink-0 items-center justify-center text-[#ff80df]">
            <Icon size={17} aria-hidden="true" />
          </span>
          <h3 className="min-w-0 flex-1 truncate bg-gradient-to-r from-[#ffeefc] to-[#ff80df] bg-clip-text text-[15px] leading-[18px] font-bold tracking-[-0.12px] text-transparent">
            {block.title}
          </h3>
          <span className="flex shrink-0 items-center gap-0.5 text-[12px] font-medium text-[#8a9095]">
            <EnhanceIcon className="size-3.5" />
            {block.credits}
          </span>
        </div>
      </div>
      <ViewRow
        jobId={block.jobId}
        proposalId={block.proposalId}
        bridge={bridge}
      />
    </section>
  );
}
