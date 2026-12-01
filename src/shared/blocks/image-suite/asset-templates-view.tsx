'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import Image from 'next/image';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';

import { OaCloseBold } from '@/shared/blocks/icons/oa';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { videoTemplateChips } from '@/shared/blocks/video-suite/template-recreate';

import type { TemplatePage, TemplatePreset } from './template-presets';

/** hero 条(工具名渐变字 + 副标 + 右侧预览视频)。导出给 world / character 域的自定义视图复用 —— 同一条 hero,不另画一份。 */
export function TemplateHero({
  title,
  subtitle,
  videoUrl,
}: {
  title: string;
  subtitle: string;
  videoUrl: string | null;
}) {
  return (
    <div className="@container/tutorial mb-3 hidden w-full shrink-0 md:block">
      <section className="group relative flex w-full flex-col gap-3 overflow-hidden rounded-[20px] p-3 @[650px]/tutorial:min-h-[197px] @[650px]/tutorial:flex-row @[650px]/tutorial:items-stretch">
        <div className="pointer-events-none absolute inset-0 rounded-[20px] bg-[linear-gradient(0deg,rgba(214,225,255,0.02),rgba(214,225,255,0.02)),linear-gradient(135deg,rgba(211,237,248,0.11)_0%,rgba(255,255,255,0.1)_6.15%,rgba(255,255,255,0)_20.09%),linear-gradient(315deg,rgba(211,237,248,0.11)_0%,rgba(255,255,255,0.1)_6.82%,rgba(255,255,255,0)_18.46%)]" />
        <div className="pointer-events-none absolute inset-[1.5px] rounded-[18.5px] bg-[#1a1a1a]" />

        <div className="relative contents @[650px]/tutorial:flex @[650px]/tutorial:max-w-[358px] @[650px]/tutorial:min-w-0 @[650px]/tutorial:flex-1 @[650px]/tutorial:flex-col @[650px]/tutorial:justify-between @[650px]/tutorial:gap-4">
          <div className="relative flex w-full flex-col gap-2">
            <h2 className="inline-block w-fit max-w-full bg-linear-to-r from-white to-[#fb23c2] bg-clip-text text-[24px] leading-6 font-bold tracking-[-0.25px] text-transparent">
              {title}
            </h2>
            <p className="font-inter text-[14px] leading-5 font-normal tracking-[-0.03px] whitespace-pre-line text-[#777a7d]">
              {subtitle}
            </p>
          </div>
        </div>

        <div className="relative order-2 aspect-video max-h-[200px] overflow-hidden rounded-[12px] bg-black @[650px]/tutorial:order-0 @[650px]/tutorial:-my-1 @[650px]/tutorial:-mr-1 @[650px]/tutorial:aspect-auto @[650px]/tutorial:max-h-none @[650px]/tutorial:min-w-0 @[650px]/tutorial:flex-1">
          {videoUrl ? (
            <>
              <video
                src={videoUrl}
                className="absolute inset-0 size-full scale-110 object-cover blur-2xl"
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
                aria-hidden="true"
              />
              <video
                src={videoUrl}
                className="absolute inset-0 size-full object-contain"
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
                aria-label={`${title} template preview`}
              />
            </>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function TemplateCard({
  preset,
  onApply,
  onOpenDetail,
  showTitle = false,
}: {
  preset: TemplatePreset;
  onApply: (preset: TemplatePreset) => void;
  onOpenDetail: (preset: TemplatePreset) => void;
  showTitle?: boolean;
}) {
  const [hovering, setHovering] = useState(false);

  return (
    <div
      className="group relative flex w-full flex-col gap-[6px] overflow-clip rounded-[16px] p-[6px] text-left transition-opacity duration-200 active:opacity-80"
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
    >
      <div className="pointer-events-none absolute inset-0 rounded-[16px] bg-[linear-gradient(0deg,rgba(214,225,255,0.02),rgba(214,225,255,0.02)),linear-gradient(135deg,rgba(211,237,248,0.11)_0%,rgba(255,255,255,0.1)_6.15%,rgba(255,255,255,0)_20.09%),linear-gradient(315deg,rgba(211,237,248,0.11)_0%,rgba(255,255,255,0.1)_6.82%,rgba(255,255,255,0)_18.46%)] transition-opacity group-hover:opacity-0" />
      <div className="pointer-events-none absolute inset-0 rounded-[16px] bg-[linear-gradient(0deg,rgba(214,225,255,0.02),rgba(214,225,255,0.02)),linear-gradient(135deg,rgba(251,35,194,1)_0%,rgba(251,35,194,0.3)_6.15%,rgba(251,35,194,0)_20.09%),linear-gradient(315deg,rgba(251,35,194,1)_0%,rgba(251,35,194,0.3)_6.82%,rgba(251,35,194,0)_18.46%)] opacity-0 transition-opacity group-hover:opacity-100" />
      <div className="pointer-events-none absolute inset-[1.5px] rounded-[14.5px] bg-[#1a1a1a]" />

      <div className="relative w-full overflow-hidden rounded-[10px] bg-white/5">
        <Image
          src={preset.poster}
          alt={preset.name || 'Template cover'}
          width={preset.posterWidth}
          height={preset.posterHeight}
          unoptimized
          className="block h-auto w-full object-cover transition-all duration-300 group-hover:scale-[1.03]"
        />
        {preset.videoUrl && hovering ? (
          <video
            src={preset.videoUrl}
            poster={preset.poster}
            muted
            loop
            playsInline
            /*
             * 只在 hover 时挂载 + ref 里手动 play(suite-tool-card 同款):
             * 一屏几十张卡各挂一个 <video preload="metadata"> 就是几十段整片
             * mp4 同时下载(asset-card 2026-08-15 实测全部停在 readyState=0),
             * 而 autoPlay 属性在 hover 挂载的时序里会被浏览器按「非静音」拦掉
             * 且不重试(2026-08-19 生产实锤)—— 显式置 muted 再 play,拒绝时
             * 静默,封面仍在。
             */
            ref={(el) => {
              if (!el) return;
              el.muted = true;
              void el.play().catch(() => undefined);
            }}
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : null}
        <div className="absolute inset-0 bg-[linear-gradient(to_top,rgba(0,0,0,0.42)_0%,rgba(0,0,0,0)_34%),rgba(0,0,0,0.42)] opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
        <div className="pointer-events-none absolute inset-0 z-2 flex items-end justify-center px-[6px] py-3">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onApply(preset);
            }}
            className="pointer-events-auto h-8 min-w-[72px] translate-y-1 cursor-pointer rounded-[8px] bg-[#e71eb8] px-4 text-[12px] leading-4 font-medium tracking-[0.05px] text-white opacity-0 transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100 hover:bg-[#fb23c2] focus-visible:translate-y-0 focus-visible:opacity-100"
          >
            Recreate
          </button>
        </div>
        {preset.tag ? (
          <span className="absolute top-[6px] right-[6px] rounded-full bg-black/55 px-2 py-1 text-[11px] leading-4 font-semibold text-white backdrop-blur-[6px]">
            {preset.tag}
          </span>
        ) : null}
      </div>
      {/*
        封面 + hover 的 Recreate,即便条目带 name)。
        motion-sync 8-3),由 showTitle 开。
      */}
      {showTitle && preset.name ? (
        <p className="relative w-full truncate px-2 py-[6px] text-[12px] leading-4 font-medium tracking-[0.05px] text-white">
          {preset.name}
        </p>
      ) : null}

      {/*
        z-1 压过无交互的角标/标题;Recreate 覆盖层 z-2 是它的兄弟,仍可点。
      */}
      <button
        type="button"
        data-testid="template-card-open"
        aria-label="Open template details"
        onClick={() => onOpenDetail(preset)}
        className="absolute inset-0 z-1 cursor-pointer rounded-[16px]"
      />
    </div>
  );
}

/** 分区名。几何与用色照 asset-detail-dialog 的同名件(那份是文件私有)。 */
function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center justify-between text-[11px] font-semibold tracking-[0.08em] text-[#696e77]">
      {children}
    </p>
  );
}

function TemplateDetailBody({
  preset,
  onApply,
}: {
  preset: TemplatePreset;
  onApply: (preset: TemplatePreset) => void;
}) {
  const [promptOpen, setPromptOpen] = useState(false);
  /*
   * See More 只在 prompt 真的会被 5 行截断时出现。420px 栏宽 13px 字号一行
   * 约 60 字符,阈值取 300 —— 差一两行的边界差异只是钮的有无,截断本身
   * 恒由 line-clamp 负责,不会出现文字被裁却无法展开的组合。
   */
  const promptOverflows = preset.prompt.length > 300;

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(preset.prompt);
      toast.success('Prompt copied');
    } catch {
      // 非安全上下文 / 用户拒权:clipboard 可能压根不存在,如实说一句。
      toast.error('Could not copy the prompt');
    }
  };

  // 视频模板的 chips 由 originInput + formId 推导(模型名 / 时长 / 比例 / 分辨率 /
  // 音轨,spec §5.2);图像模板沿用比例 + 分辨率档。
  const chips: string[] =
    preset.resourceType === 'video'
      ? videoTemplateChips(preset)
      : [preset.aspectRatio, preset.resolutionTier].filter(
          (chip): chip is NonNullable<typeof chip> => Boolean(chip)
        );

  return (
    <>
      <div className="flex h-[46%] w-full shrink-0 items-center justify-center overflow-hidden bg-[#101112] p-3 md:h-auto md:min-w-0 md:flex-1 md:p-8">
        {preset.videoUrl ? (
          <video
            src={preset.videoUrl}
            className="h-full w-full rounded-xl object-contain"
            autoPlay
            muted
            loop
            playsInline
            controls
            preload="metadata"
            aria-label={preset.name || 'Template preview'}
          />
        ) : (
          <Image
            src={preset.poster}
            alt={preset.name || 'Template cover'}
            width={preset.posterWidth}
            height={preset.posterHeight}
            unoptimized
            className="h-full w-full rounded-xl object-contain"
          />
        )}
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-white/[0.06] bg-[#1b1d1f] p-4 md:w-[420px] md:flex-none md:border-t-0 md:border-l md:p-6">
        {/* pr-8 给右上角的 ✕ 让位,长模板名 truncate 不钻到钮底下。 */}
        <div className="min-w-0 shrink-0 pr-8">
          <DialogTitle className="truncate text-lg leading-7 font-medium text-[#edeef0]">
            {preset.name || 'Template'}
          </DialogTitle>
          <DialogDescription className="mt-1 text-xs text-[#696e77]">
            Details
          </DialogDescription>
        </div>

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
          <div className="px-2 py-1">
            <SectionLabel>
              PROMPT
              <button
                type="button"
                data-testid="template-detail-copy-prompt"
                aria-label="Copy prompt"
                onClick={() => void copyPrompt()}
                className="flex size-6 cursor-pointer items-center justify-center rounded-[6px] text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-[#edeef0]"
              >
                <Copy size={13} />
              </button>
            </SectionLabel>
            <p
              className={`mt-1.5 text-[13px] leading-5 whitespace-pre-wrap text-[#edeef0] ${
                promptOverflows && !promptOpen ? 'line-clamp-5' : ''
              }`}
            >
              {preset.prompt}
            </p>
            {promptOverflows ? (
              <button
                type="button"
                onClick={() => setPromptOpen((current) => !current)}
                className="mt-2 cursor-pointer text-xs font-semibold text-[#edeef0] hover:underline"
              >
                {promptOpen ? 'See Less' : 'See More'}
              </button>
            ) : null}
          </div>

          {chips.length > 0 ? (
            <div className="mt-4 px-2 py-1">
              <SectionLabel>SETTINGS</SectionLabel>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {chips.map((chip) => (
                  <span
                    key={chip}
                    className="rounded-[6px] bg-white/[0.08] px-1.5 py-0.5 text-[11px] leading-4 font-medium text-[#edeef0]"
                  >
                    {chip}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="mt-4 shrink-0 border-t border-white/[0.06] pt-4">
          <button
            type="button"
            data-testid="template-detail-recreate"
            onClick={() => onApply(preset)}
            className="h-10 w-full cursor-pointer rounded-xl bg-[#e71eb8] px-6 text-sm font-medium text-white transition-colors hover:bg-[#fb23c2]"
          >
            Recreate
          </button>
        </div>
      </div>
    </>
  );
}

/**
 * 全视口模态,左区大图,右栏 PROMPT(5 行截断 + See More)/ SETTINGS(比例、
 * 分辨率两枚 chip)+ 底部 Recreate;Esc / ✕ 关闭。数据全部来自列表页手上的
 * preset,零新增请求;Recreate 走与卡片同一条 onApply,应用后关闭弹层。
 * 走 Radix Dialog 的理由同 asset-detail-dialog 头注 §一:Esc、焦点陷阱、
 * 焦点归还三条都是硬要求,全由 Radix 提供,本文件不自己实现任何一条。
 */
function TemplateDetailDialog({
  preset,
  onClose,
  onApply,
}: {
  preset: TemplatePreset | null;
  onClose: () => void;
  onApply: (preset: TemplatePreset) => void;
}) {
  /** 退出动画那 200ms 里 preset 已是 null,记住最后一张,内容不闪空。 */
  const lastPresetRef = useRef<TemplatePreset | null>(null);
  useEffect(() => {
    if (preset) lastPresetRef.current = preset;
  }, [preset]);
  const shown = preset ?? lastPresetRef.current;

  return (
    <Dialog
      open={preset !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        data-testid="template-detail"
        showCloseButton={false}
        overlayClassName="bg-[rgba(9,9,10,0.86)] backdrop-blur-[6px]"
        className="flex h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-[1400px] flex-col gap-0 overflow-hidden rounded-2xl border-[rgba(214,225,255,0.1)] bg-[#121314] p-0 text-[#edeef0] sm:max-w-[1400px] md:h-[calc(100vh-80px)] md:w-[calc(100vw-80px)] md:flex-row md:rounded-[20px]"
      >
        <DialogClose className="absolute top-3 right-3 z-10 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-[#696e77] text-white transition-colors hover:bg-[#7d838c]">
          <OaCloseBold size={16} />
          <span className="sr-only">Close template details</span>
        </DialogClose>
        {/* open=false 时 Radix 不挂载内容,shown 为 null 只发生在从未打开过时。 */}
        {shown ? (
          <TemplateDetailBody
            key={shown.id}
            preset={shown}
            onApply={onApply}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function GridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-2.5" aria-hidden="true">
      {[0, 1, 2, 3].map((item) => (
        <div
          key={item}
          className="aspect-[9/16] animate-pulse rounded-[16px] bg-white/5"
        />
      ))}
    </div>
  );
}

function distributeTemplates(items: TemplatePreset[], count: number) {
  const columns = Array.from({ length: count }, () => [] as TemplatePreset[]);
  const heights = Array.from({ length: count }, () => 0);
  for (const item of items) {
    const target = heights.indexOf(Math.min(...heights));
    columns[target].push(item);
    heights[target] += item.posterHeight / item.posterWidth + 0.025;
  }
  return columns;
}

export function AssetTemplatesView({
  hero,
  filters,
  introTool,
  onApply,
}: {
  hero: { title: string; subtitle: string } | null;
  /** `/api/templates` 的查询维度(见 template-filters.ts)。 */
  filters: { resourceType: 'image' | 'video'; tools?: string[] };
  introTool?: string;
  onApply: (preset: TemplatePreset) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const masonryRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);
  /**
   * 请求代际。`filters` 在挂载期可以变(工作台切工具面不卸载这棵树),
   * 旧代的响应回来时必须认得出自己已经过期 —— 不然「切到 create-video 之后
   * text-to-image 那批还没落地」的响应会覆盖新筛选刚清空的列表,外加把旧
   * cursor 接到新筛选的 Load More 上。挂载 / 筛选变化的 effect 里 +1,
   * `loadPage` 发请求前记一份快照,响应回来对不上就整段跳过(含 finally)。
   */
  const generationRef = useRef(0);
  const [items, setItems] = useState<TemplatePreset[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [columnCount, setColumnCount] = useState(2);
  const [detail, setDetail] = useState<TemplatePreset | null>(null);
  const [intro, setIntro] = useState<{
    title: string;
    description: string;
    previewVideoUrl: string | null;
  } | null>(null);

  const toolsKey = filters.tools?.join(',') ?? '';

  const loadPage = useCallback(
    async (cursor: string | null) => {
      if (loadingRef.current) return;
      loadingRef.current = true;
      if (cursor) setLoadingMore(true);
      // 发请求前记快照:响应回来时只信这一份,不信闭包外面的 `filters`
      // (闭包捕获的是发起请求那一刻的 filters,而 generationRef 是全局唯一
      // 的「现在是第几代」计数器,两者必须比对同一个东西才分辨得出过期)。
      const generation = generationRef.current;
      try {
        const params = new URLSearchParams({
          resourceType: filters.resourceType,
        });
        if (toolsKey) params.set('tool', toolsKey);
        if (cursor) params.set('cursor', cursor);
        const response = await fetch(`/api/templates?${params.toString()}`);
        if (!response.ok) throw new Error(`Templates: ${response.status}`);
        const page = (await response.json()) as TemplatePage;
        // 代际已经翻篇(筛选在飞行期间变了):这份数据属于上一批筛选,
        // 落地它就是把「新筛选空列表」覆盖成「旧筛选的结果」。
        if (generation !== generationRef.current) return;
        setItems((current) => {
          if (!cursor) return page.items;
          const known = new Set(current.map((item) => item.id));
          return [
            ...current,
            ...page.items.filter((item) => !known.has(item.id)),
          ];
        });
        setNextCursor(page.nextCursor);
        setHasMore(page.hasMore);
        setLoadError(false);
      } catch {
        if (generation !== generationRef.current) return;
        if (!cursor) {
          setItems([]);
          setNextCursor(null);
          setHasMore(false);
          setLoadError(true);
        }
      } finally {
        // 过期请求的 finally 不许碰 loadingRef/loading —— 那两个此刻归新一代
        // 那次调用管:它自己在发起时已经把 loadingRef 置 true,这里再置 false
        // 会让新请求还没回来就被判定成「不在飞」,重入闸门形同虚设。
        if (generation === generationRef.current) {
          loadingRef.current = false;
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [filters.resourceType, toolsKey]
  );

  useEffect(() => {
    // 挂载或筛选变化都会让 loadPage 换身份(deps: resourceType/toolsKey),
    // 这个 effect 因此在两种情况下都跑。翻代 + 清空在飞标记,再清空上一批
    // 筛选的数据 —— 不清的话切筛选那一帧会闪一下上一个工具的模板。
    generationRef.current += 1;
    loadingRef.current = false;
    setItems([]);
    setNextCursor(null);
    setHasMore(false);
    setLoadError(false);
    setLoading(true);
    void loadPage(null);
  }, [loadPage]);

  useEffect(() => {
    if (!introTool) {
      setIntro(null);
      return;
    }
    // 切 introTool(A→B)时先清掉 A 的 hero,不然 B 还在飞行/失败退回时会
    // 继续显示上一个工具的标题/预览视频。
    setIntro(null);
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(
          `/api/templates/intro?tool=${encodeURIComponent(introTool)}`
        );
        if (!response.ok) throw new Error(`Templates intro: ${response.status}`);
        const body = (await response.json()) as {
          intro: {
            tool: string;
            title: string;
            description: string;
            previewVideoUrl: string | null;
          } | null;
        };
        if (!cancelled) setIntro(body.intro);
      } catch {
        // 失败忽略:hero 退回 `hero` 传的文字。
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [introTool]);

  useEffect(() => {
    const container = masonryRef.current;
    if (!container) return;
    const update = (width: number) => {
      const mobile = window.matchMedia('(max-width: 767px)').matches;
      const minColumnWidth = mobile ? 160 : 280;
      setColumnCount(
        Math.max(1, Math.floor((width + 10) / (minColumnWidth + 10)))
      );
    };
    update(container.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) =>
      update(entry?.contentRect.width ?? container.clientWidth)
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, [loading]);

  const columns = useMemo(
    () => distributeTemplates(items, columnCount),
    [items, columnCount]
  );

  const loadNextPage = () => {
    if (hasMore && nextCursor && !loadingRef.current) {
      void loadPage(nextCursor);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollerRef}
        onScroll={(event) => {
          const element = event.currentTarget;
          if (
            element.scrollHeight - element.scrollTop - element.clientHeight <=
            320
          ) {
            loadNextPage();
          }
        }}
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 md:px-1 md:pb-2"
      >
        {hero ? (
          <TemplateHero
            title={intro?.title ?? hero.title}
            subtitle={intro?.description ?? hero.subtitle}
            videoUrl={intro?.previewVideoUrl ?? null}
          />
        ) : null}

        {loading ? (
          <GridSkeleton />
        ) : loadError && items.length === 0 ? (
          <p className="py-10 text-center text-[13px] text-[#9ba1a6]">
            Templates are temporarily unavailable.
          </p>
        ) : (
          <div ref={masonryRef} className="flex w-full gap-2.5">
            {columns.map((column, columnIndex) => (
              <div
                key={columnIndex}
                className="flex min-w-0 flex-1 flex-col gap-2.5"
              >
                {column.map((preset) => (
                  <TemplateCard
                    key={preset.id}
                    preset={preset}
                    onApply={onApply}
                    onOpenDetail={setDetail}
                    showTitle={introTool === 'motion-sync'}
                  />
                ))}
              </div>
            ))}
          </div>
        )}

        {hasMore ? (
          <div className="flex justify-center py-4">
            <button
              type="button"
              disabled={loadingMore}
              onClick={loadNextPage}
              className="h-8 cursor-pointer rounded-[10px] bg-white/8 px-[10px] text-[12px] leading-4 font-medium text-[#d7d9dc] transition-colors hover:bg-white/12 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loadingMore ? 'Loading...' : 'Load More'}
            </button>
          </div>
        ) : null}
      </div>

      <TemplateDetailDialog
        preset={detail}
        onClose={() => setDetail(null)}
        onApply={(preset) => {
          onApply(preset);
          setDetail(null);
        }}
      />
    </div>
  );
}
