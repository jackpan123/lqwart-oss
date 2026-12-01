'use client';

/**
 * 搬到 agent-chat/ 与 Agent Ori 共用 —— 这一族全是纯展示件,没有域概念)。
 *
 * markdown 正文(`.agent-markdown`)、可折叠的工序组、生成媒体组卡
 * (「图标 + Generated Images + by 模型名」+ 89×89 四列网格)、成片卡,
 * 每条消息尾部再跟一行 👍👎✨。真聊天流与 example 回放**共用这一份**
 * (此前两边各画一套,顺手消重)。
 *
 * markdown 走 markdown-it 且 `html: false` —— agent 输出与示例文案都当
 * 不可信文本处理,不给它开 HTML 口子(markdown-content.tsx 同款配置)。
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import Image from 'next/image';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Download,
  FileAudio,
  FileVideo,
  Image as ImageIcon,
  Loader2,
  Play,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import MarkdownIt from 'markdown-it';
import { toast } from 'sonner';

import { OaCreditsGem } from '@/shared/blocks/icons/oa';
import { AssetAnchoredPopover } from '@/shared/blocks/image-suite/asset-anchored-popover';
import { saveBlob } from '@/shared/blocks/image-suite/asset-download';
import {
  assetUrl,
  corsSafeUrl,
  videoFrameUrl,
} from '@/shared/blocks/image-suite/asset-url';
import { ModelBrandGlyph } from '@/shared/blocks/image-suite/provider-icons';
import { ReferencePreviewLightbox } from '@/shared/blocks/image-suite/reference-preview-lightbox';

const FOLDABLE_MAX_PX = 100;

/*
 * `html: false` 关掉原始 HTML(agent 输出是不可信文本);markdown-it 自带的
 * validateLink 默认已拦 javascript:/vbscript:/file: 与非图片的 data:。
 * 外链再补 rel/target —— 与 markdown-content.tsx 的既有规则对齐,聊天流里
 * 一个裸链接(linkify 也会生成)不该能拿到 opener。
 */
const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
md.renderer.rules.link_open = (tokens, idx, options, _env, renderer) => {
  const token = tokens[idx];
  const href = token.attrGet('href');
  if (href && /^https?:\/\//i.test(href)) {
    token.attrSet('target', '_blank');
    token.attrSet('rel', 'noopener noreferrer nofollow');
  }
  return renderer.renderToken(tokens, idx, options);
};

const MARKDOWN_CLASS = [
  'text-[14px] leading-[1.55] text-[#edeef0]',
  '[&_p]:my-0 [&_p+p]:mt-3',
  '[&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5',
  '[&_li]:my-1 [&_li::marker]:text-[#6f7479]',
  '[&_strong]:font-semibold [&_strong]:text-white',
  '[&_em]:italic',
  '[&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-[15px] [&_h1]:font-bold [&_h1]:text-white',
  '[&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-[14px] [&_h2]:font-bold [&_h2]:text-white',
  '[&_h3]:mt-3 [&_h3]:mb-1.5 [&_h3]:text-[13px] [&_h3]:font-bold [&_h3]:text-white',
  /* h4–h6 也要给:preflight 把所有标题重置成正文尺寸,不写就与正文无异。 */
  '[&_h4]:mt-3 [&_h4]:mb-1 [&_h4]:text-[13px] [&_h4]:font-semibold [&_h4]:text-white',
  '[&_h5]:mt-3 [&_h5]:mb-1 [&_h5]:text-[12px] [&_h5]:font-semibold [&_h5]:text-white',
  '[&_h6]:mt-3 [&_h6]:mb-1 [&_h6]:text-[12px] [&_h6]:font-semibold [&_h6]:text-[#b0b4ba]',
  /* 表格:markdown-it 默认开着 table 规则,而 preflight 抹掉了边框与内
     边距 —— 不补的话一张分镜表会糊成一堆挤在一起的字(审查实测)。 */
  '[&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_table]:text-[12px]',
  '[&_th]:border [&_th]:border-white/10 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold [&_th]:text-white',
  '[&_td]:border [&_td]:border-white/10 [&_td]:px-2 [&_td]:py-1 [&_td]:align-top',
  '[&_a]:text-[#fb23c2] [&_a]:underline [&_a]:underline-offset-2',
  '[&_code]:rounded [&_code]:bg-white/[0.08] [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[12px]',
  '[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-[8px] [&_pre]:bg-white/[0.05] [&_pre]:p-3',
  '[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-white/20 [&_blockquote]:pl-3 [&_blockquote]:text-[#b0b4ba]',
  '[&_hr]:my-4 [&_hr]:border-white/10',
  /*     markdown-it 默认就渲染图片语法,不用开 html;这里只管它长什么样。
     不写的话 preflight 下 <img> 会按原图尺寸铺满整栏。 */
  '[&_img]:my-2 [&_img]:block [&_img]:size-[200px] [&_img]:max-w-full [&_img]:rounded-[8px] [&_img]:border [&_img]:border-[rgba(214,225,255,0.12)] [&_img]:object-cover',
].join(' ');

/**
 * 服务端按 600 字符切块落 token,切点随机 —— 落在 `**` 或围栏中间时,整段
 * 直接过 markdown 会把未闭合标记原样吐出来。此前的对策是「流式期间干脆不
 * 渲染 markdown」,代价是一个能跑好几分钟的回合里,用户全程看着 `**加粗**`
 *
 * 这里改成:只在**末尾**补齐未闭合的标记再渲染。补的是最后一段的收尾,
 * 不改正文一个字符;下一块 token 到了重算一次,收尾自然被替换掉。
 */
function balanceStreamingMarkdown(text: string): string {
  let out = text;
  /* 代码围栏:奇数条 = 有一段没关。先补它,后面的行内标记就不必管围栏内的。 */
  const fences = out.match(/^```/gm)?.length ?? 0;
  if (fences % 2 === 1) out += '\n```';
  /* 围栏外的行内标记:`**`(加粗)与单反引号(行内代码)。 */
  const outside = out.replace(/```[\s\S]*?```/g, '');
  if ((outside.match(/\*\*/g)?.length ?? 0) % 2 === 1) out += '**';
  const inlineTicks = outside.replace(/```/g, '').match(/`/g)?.length ?? 0;
  if (inlineTicks % 2 === 1) out += '`';
  return out;
}

export function AgentMarkdown({
  text,
  /** 流式期间正文仍按 markdown 排版,只是先给未闭合标记补个尾。 */
  streaming,
}: {
  text: string;
  streaming?: boolean;
}) {
  const html = useMemo(
    () =>
      text ? md.render(streaming ? balanceStreamingMarkdown(text) : text) : '',
    [text, streaming]
  );
  if (!text) return null;
  return (
    <div
      className={`${MARKDOWN_CLASS} [overflow-wrap:anywhere] break-words`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/**
 * 内容高度 >100px 时收进 `max-h-[100px]`,下面粘一颗 `Expand` / `Collapse`。
 * 不折的话粘一份 3000 字的剧本进去,气泡会把整条聊天流顶到看不见前后文
 * "collapsed"` 出现 1 次)。
 *
 * 量高度用 ResizeObserver 而不是一次性读 scrollHeight:字体加载完、图片
 * 落位、窗口变窄都会改高度,只量一次会把「刚好 100 出头」的消息永远判成
 * 不可折。
 */
export function FoldableUserContent({ children }: { children: ReactNode }) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [foldable, setFoldable] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const node = contentRef.current;
    if (!node) return;
    const measure = () => setFoldable(node.scrollHeight > FOLDABLE_MAX_PX);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const collapsed = foldable && !expanded;
  return (
    <div className="relative flex flex-col">
      <div
        ref={contentRef}
        data-foldable-state={
          foldable ? (expanded ? 'expanded' : 'collapsed') : undefined
        }
        className={`relative overflow-hidden ${collapsed ? 'max-h-[100px]' : ''}`}
      >
        {children}
      </div>
      {foldable ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="sticky bottom-1 mx-auto mt-2 flex h-6 cursor-pointer items-center gap-[3px] self-center rounded-md bg-white/[0.1] px-1.5 py-1 text-[11px] font-semibold tracking-[0.1px] text-white backdrop-blur-[6px] transition-colors hover:bg-white/[0.16]"
        >
          {expanded ? 'Collapse' : 'Expand'}
          <ChevronDown
            size={14}
            className={`transition-transform duration-350 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              expanded ? 'rotate-180' : ''
            }`}
          />
        </button>
      ) : null}
    </div>
  );
}

/**
 * 收起时只见首行,展开列出全部步骤。单条时不给箭头(没有可展开的东西)。
 */
export function StepGroup({ titles }: { titles: string[] }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (titles.length === 0) return null;
  /*
   * - 折叠行永远是**最后一步的标题 + 16px 尖角**(单步也有尖角,展开后标题不变、
   * - 展开 = 行下 8px 处一张 r18 深卡(bg #101112),内层 px-2 py-1.5,每步一行
   *   `py-2.5 pr-2.5 pl-1`:20px 见方的槽里一枚 12px 圆环(1.3px 描边)打勾,
   *   标题 13px/20px/500/#edeef0;超过 430px 卡内滚动。
   */
  const last = titles[titles.length - 1];
  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-4 cursor-pointer items-center gap-1 self-start text-left text-[12px] leading-4 text-[#696e77] transition-colors hover:text-[#b0b4ba]"
      >
        <span className="min-w-0 truncate">{last}</span>
        <ChevronRight
          size={16}
          className={`shrink-0 transition-transform duration-200 ${open ? 'rotate-90' : ''}`}
        />
      </button>
      <div
        id={panelId}
        aria-hidden={!open}
        className={`grid transition-[grid-template-rows,opacity,margin] duration-300 ease-out ${
          open
            ? 'mt-2 grid-rows-[1fr] opacity-100'
            : 'grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="flex flex-col overflow-hidden rounded-[18px] bg-[#101112]">
            <ul className="flex max-h-[430px] w-full flex-col overflow-x-hidden overflow-y-auto px-2 py-1.5">
              {titles.map((title, i) => (
                <li
                  key={`${title}:${i}`}
                  className="flex w-full items-start gap-2 py-2.5 pr-2.5 pl-1"
                >
                  <span className="flex size-5 shrink-0 items-center justify-center">
                    <span className="grid size-3 place-items-center rounded-full border-[1.3px] border-[#b0b4ba] text-[#edeef0]">
                      <Check size={7} strokeWidth={2.5} />
                    </span>
                  </span>
                  <span className="min-w-0 text-[13px] leading-5 font-medium text-[#edeef0]">
                    {title}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

export type MediaGroupKind = 'image' | 'video' | 'audio';

const GROUP_LABEL: Record<MediaGroupKind, string> = {
  image: 'Generated Images',
  video: 'Generated Videos',
  audio: 'Generated Audios',
};

const GROUP_ICON: Record<MediaGroupKind, typeof ImageIcon> = {
  image: ImageIcon,
  video: FileVideo,
  audio: FileAudio,
};

/**
 * 生成媒体组卡:头行「图标 + Generated Images + by 模型名」,下面 89×89
 */
export function MediaGroupCard({
  kind,
  model,
  keys,
  caption,
  labels,
}: {
  kind: MediaGroupKind;
  model?: string;
  /**
   * **R2 键**(不是 URL)—— assetUrl 只做前缀拼接,喂完整 URL 会拼出双
   * 前缀且静默破图。字段此前叫 urls,给后续接线埋雷,已改名(审查实锤)。
   */
  keys: string[];
  /** 覆盖头行标题(示例里有「用户上传件」这种并非生成物的组)。 */
  caption?: string;
  /** 音频条的标注(时长等),与 keys 同序,可选。 */
  labels?: string[];
}) {
  const Icon = GROUP_ICON[kind];
  /** 点开的那一格(图走既有灯箱,视频走下面那层播放覆盖)。 */
  const [preview, setPreview] = useState<number | null>(null);
  /* 缺 media base 时 assetUrl 返 null —— 按仓库纪律整格不渲染,不拼坏地址。 */
  const resolved = Array.from(
    new Set(keys.map((key) => assetUrl(key)).filter((u): u is string => !!u))
  );
  if (resolved.length === 0) return null;
  const title = caption ?? GROUP_LABEL[kind];

  return (
    <div className="relative min-h-[20px] py-2.5 pr-2.5">
      <div className="flex w-full items-center gap-2">
        <span className="flex size-5 shrink-0 items-center justify-center text-[#8a9095]">
          <Icon size={14} />
        </span>
        <div className="min-w-0 text-[13px] leading-5 font-medium text-[#d5d7da]">
          {title}
          {model ? (
            <span className="ml-1 font-normal text-[#8a9095]">by {model}</span>
          ) : null}
        </div>
      </div>

      {kind === 'audio' ? (
        <div className="mt-2 space-y-1.5 pl-7">
          {resolved.map((src, i) => (
            <div
              key={src}
              className="rounded-[10px] border border-white/[0.06] bg-[#101112] px-3 py-2"
            >
              {labels?.[i] ? (
                <p className="text-[12px] text-[#b0b4ba]">{labels[i]}</p>
              ) : null}
              <audio
                src={src}
                controls
                preload="none"
                className="mt-1 h-9 w-full"
              />
            </div>
          ))}
        </div>
      ) : (

        <div className="mt-2 flex flex-wrap gap-1.5 pl-7">
          {resolved.map((src, index) => (
            <button
              key={src}
              type="button"
              aria-label={`Open ${kind} ${index + 1}`}
              onClick={() => setPreview(index)}
              className="relative size-[90px] cursor-zoom-in overflow-hidden rounded-[8px] border border-white/[0.08] bg-[#141517] transition-colors hover:border-white/[0.24]"
            >
              {/* 视频格走 CF 边缘取帧,**绝不在列表里摆 <video> 当封面**
                  (asset-url.ts / shot-media.ts 头注的既有纪律)。 */}
              <Image
                src={kind === 'video' ? videoFrameUrl(src, 256) : src}
                alt={caption ?? ''}
                fill
                sizes="90px"
                unoptimized
                className="object-cover"
              />
              {kind === 'video' ? (
                <span className="absolute inset-0 flex items-center justify-center bg-black/20 text-white">
                  <Play size={18} fill="currentColor" />
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}

      {/* 图走仓库既有的灯箱(左右切换 + Esc);视频另起一层带 <video> 的覆盖。 */}
      {kind === 'image' ? (
        <ReferencePreviewLightbox
          refs={resolved}
          index={preview}
          onIndexChange={setPreview}
        />
      ) : kind === 'video' && preview !== null && resolved[preview] ? (
        <VideoLightbox
          src={resolved[preview]}
          onClose={() => setPreview(null)}
        />
      ) : null}
    </div>
  );
}

/** 生成视频的播放覆盖层(图片那条走 ReferencePreviewLightbox,别混用)。 */
function VideoLightbox({ src, onClose }: { src: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90"
      onClick={onClose}
    >
      <button
        type="button"
        aria-label="Close preview"
        onClick={onClose}
        className="absolute top-4 right-4 flex size-9 cursor-pointer items-center justify-center rounded-full bg-white/[0.1] text-white transition-colors hover:bg-white/[0.2]"
      >
        <X size={18} />
      </button>
      <video
        src={src}
        controls
        autoPlay
        playsInline
        className="max-h-[88vh] max-w-[88vw]"
        onClick={(event) => event.stopPropagation()}
      />
    </div>
  );
}

/** 成片卡:标题 + 播放器 + Download(跨源要经 corsSafeUrl 取 blob 再存)。 */
export function TrailerCard({
  title,
  videoKey,
  posterKey,
  downloadName,
}: {
  title: string;
  videoKey: string;
  posterKey?: string;
  downloadName?: string;
}) {
  const [downloading, setDownloading] = useState(false);
  /* 缺配置时 assetUrl 返 null ⇒ 整卡不渲染(asset-url.ts 的既有纪律:
     不摆一个必然 404 的标签)。`?? key` 的兜底会让这条降级变成死代码。 */
  const src = assetUrl(videoKey);
  const poster = posterKey ? assetUrl(posterKey) : null;
  if (!src) return null;

  const download = async () => {
    // media 域跨源,<a download> 会被浏览器忽略成导航 —— 经 CORS 独立缓存键
    // fetch 成 blob 再存(corsSafeUrl 纪律,#108 画布同款坑)。
    // 存盘走仓库既有的 saveBlob:它把 <a> 真插进文档并**延迟 1s 再 revoke**
    // ——「点完立刻 revoke」会撤在下载接手之前(asset-download.ts 记着的教训)。
    setDownloading(true);
    try {
      const res = await fetch(corsSafeUrl(src));
      if (!res.ok) throw new Error(String(res.status));
      saveBlob(await res.blob(), downloadName ?? 'director-export.mp4');
    } catch {
      toast.error('Download failed — try again in a moment.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="max-w-[85%] rounded-[16px] border border-white/[0.08] bg-[#101112] p-3">
      <p className="flex items-center gap-2 text-[13px] font-semibold text-[#fb23c2]">
        <Clapperboard size={14} />
        {title}
      </p>
      <video
        src={src}
        poster={poster ?? undefined}
        controls
        preload="metadata"
        className="mt-2 w-full rounded-[10px]"
      />
      <button
        type="button"
        onClick={() => void download()}
        disabled={downloading}
        className="mt-3 flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] bg-white/[0.08] text-[13px] font-medium text-white transition-colors hover:bg-white/[0.12] disabled:cursor-default disabled:opacity-60"
      >
        {downloading ? (
          <Loader2 size={14} className="animate-spin" />
        ) : (
          <Download size={14} />
        )}
        Download
      </button>
    </div>
  );
}

/**
 * 正文按 markdown 渲染。
 */
export function DocCard({ title, body }: { title?: string; body: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="rounded-[14px] border border-white/[0.08] bg-[#101112] p-3">
      {title ? (
        <p className="mb-1.5 text-[13px] font-semibold text-white">{title}</p>
      ) : null}
      <div
        className={
          expanded
            ? ''
            : 'relative max-h-[132px] overflow-hidden after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-10 after:bg-gradient-to-t after:from-[#101112] after:to-transparent'
        }
      >
        <AgentMarkdown text={body} />
      </div>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="mt-2 cursor-pointer text-[12px] font-medium text-[#b0b4ba] transition-colors hover:text-white"
      >
        {expanded ? 'Collapse' : 'Expand'}
      </button>
    </div>
  );
}

/** Credits Used 浮层的一行(服务端 breakdown 的形状)。 */
export interface AgentCreditLine {
  label: string;
  credits: number;
}

/**
 * 显示名 → 供应商标。
 *
 * 服务端的 breakdown 只带模型**显示名**(`fact.displayName`),没有 slug、
 * 也没有 provider —— 而 `resolveBrand` 的规则全是 slug 前缀正则。把显示名
 * 归一成 slug 形状再喂进去,`GPT Image 2`→`gpt-image-2`、`Seedance 2.5`→
 * `seedance-2.5`、`Lyria 3`→`lyria-3` 都能命中;命中不了就是中性方块标
 * (`generic`)—— 这是**静默降级**,不是错误,别指望它对每个模型都对。
 */
function brandSlugOf(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * 落既有 /api/user/submit-feedback,不为它单开表;example 传 locked 呈禁用。
 *
 * ——所以这里也不再把 `✦ 18` 印在行上。
 */
export function FeedbackRow({
  messageKey,
  locked,
  creditsUsed,
  breakdown,
  agentLabel,
  surfaceLabel = 'Director chat',
}: {
  messageKey: string;
  locked?: boolean;
  creditsUsed?: number;
  /** 该回合每笔生成单(服务端 awaiting_user_input.payload.breakdown)。 */
  breakdown?: AgentCreditLine[];
  /** agent 模型显示名,给 token 那一行做 label。 */
  agentLabel?: string;
  /** 反馈正文的来源前缀 —— 多个 agent 域共用这行时用它区分。 */
  surfaceLabel?: string;
}) {
  const [sent, setSent] = useState<'up' | 'down' | null>(null);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const creditsButtonRef = useRef<HTMLButtonElement>(null);

  const creditLines = useMemo(() => {
    const merged = new Map<
      string,
      { label: string; credits: number; agent: boolean }
    >();
    for (const line of breakdown ?? []) {
      if (!Number.isFinite(line.credits) || line.credits <= 0) continue;
      const existing = merged.get(line.label);
      if (existing) existing.credits += line.credits;
      else
        merged.set(line.label, {
          label: line.label,
          credits: line.credits,
          agent: false,
        });
    }
    const rows = Array.from(merged.values());
    if (typeof creditsUsed === 'number' && creditsUsed > 0) {
      rows.push({
        label: agentLabel ?? 'Director agent',
        credits: creditsUsed,
        agent: true,
      });
    }
    return rows;
  }, [breakdown, creditsUsed, agentLabel]);

  const creditsTotal = creditLines.reduce((sum, line) => sum + line.credits, 0);

  const rate = async (vote: 'up' | 'down') => {
    if (locked) return;

    if (sent === vote) {
      setSent(null);
      return;
    }
    setSent(vote);
    try {
      const res = await fetch('/api/user/submit-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: `[${surfaceLabel}] ${vote === 'up' ? 'helpful' : 'not helpful'} (${messageKey})`,
          page: window.location.pathname,
        }),
      });
      const payload = (await res.json()) as { code?: number };
      if (payload.code !== 0) {
        setSent(null);
        toast.error('Could not send feedback.');
        return;
      }
      toast.success('Thanks — this helps us improve');
    } catch {
      setSent(null);
      toast.error('Could not send feedback.');
    }
  };

  const btn = (active: boolean) =>
    `flex size-7 items-center justify-center rounded-[8px] transition-colors ${
      locked
        ? 'cursor-not-allowed text-[#4a4e53]'
        : active
          ? 'cursor-default bg-white/[0.08] text-white'
          : 'cursor-pointer text-[#b0b4ba] hover:bg-white/[0.06] hover:text-white'
    }`;

  return (
    <div className="flex w-full items-center gap-0">
      <button
        type="button"
        aria-label="Helpful"
        disabled={locked}
        onClick={() => void rate('up')}
        className={btn(sent === 'up')}
      >
        <ThumbsUp size={16} />
      </button>
      <button
        type="button"
        aria-label="Not helpful"
        disabled={locked}
        onClick={() => void rate('down')}
        className={btn(sent === 'down')}
      >
        <ThumbsDown size={16} />
      </button>
      {/*
        白送的回合摆一个「-0」是编造。浮层必须走 AssetAnchoredPopover:
        聊天列是 overflow-y-auto,absolute 浮层会被祖先裁掉(本工程已栽三次)。
      */}
      {creditLines.length > 0 ? (
        <>
          <button
            ref={creditsButtonRef}
            type="button"
            aria-label="Credits Used"
            aria-expanded={creditsOpen}
            title="Credits Used"
            onClick={() => setCreditsOpen((v) => !v)}
            className={`flex size-7 items-center justify-center rounded-[8px] transition-colors ${
              creditsOpen
                ? 'cursor-pointer bg-white/[0.08] text-white'
                : 'cursor-pointer text-[#6f7479] hover:bg-white/[0.06] hover:text-white'
            }`}
          >
            <OaCreditsGem size={14} />
          </button>
          {creditsOpen ? (
            <AssetAnchoredPopover
              anchor={creditsButtonRef}
              onClose={() => setCreditsOpen(false)}
              testId="director-credits-used"
              side="bottom"
              align="start"
              role="group"
              ariaLabel="Credits Used"
              className="z-[60] max-w-[min(360px,80vw)] min-w-[170px]"
            >
              <div className="p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12px] font-medium text-white">
                    Credits Used
                  </span>
                  <span className="text-[12px] font-semibold text-white tabular-nums">
                    {creditsTotal}
                  </span>
                </div>
                <ul className="mt-4 flex flex-col gap-4 border-t border-dashed border-white/[0.12] pt-4">
                  {creditLines.map((line) => (
                    <li
                      key={`${line.label}:${line.agent ? 'agent' : 'gen'}`}
                      className="flex items-center gap-2"
                    >
                      <span className="flex size-4 shrink-0 items-center justify-center text-[#b0b4ba]">
                        {line.agent ? (
                          <OaCreditsGem size={12} />
                        ) : (
                          <ModelBrandGlyph
                            slug={brandSlugOf(line.label)}
                            className="h-full w-full"
                          />
                        )}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[12px] text-[#d5d7da]">
                        {line.label}
                      </span>
                      <span className="shrink-0 text-[12px] text-[#8a9095] tabular-nums">
                        {line.credits}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </AssetAnchoredPopover>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
