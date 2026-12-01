'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Image from 'next/image';
import { isToolAvailable } from '@/config/tools/availability';

import { PROMPT_ASSISTANCE_AVAILABLE } from '@/platform/registry/provider-policy';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Loader2,
  Maximize2,
  Minimize2,
  Share2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';

import { useRouter } from '@/core/i18n/navigation';
import {
  OaBrandKit,
  OaCloseBold,
  OaDownload,
  OaFolder,
  OaLabel,
  OaStar,
} from '@/shared/blocks/icons/oa';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import type { AssetLibraryItem } from '@/shared/contracts/asset-library';
import type { AssetReference } from '@/shared/contracts/asset-mutations';
import type { AssetCollectionKind } from '@/shared/hooks/use-asset-collections';
import { useAssetDetail } from '@/shared/hooks/use-asset-detail';
import { saveAssetToBrandKit } from '@/shared/lib/brand-kit-client';

import type { AssetCardMenuActions } from './asset-card';
import {
  AssetCollectionPicker,
  handleMenuArrowKeys,
} from './asset-collection-picker';
import { assetFacetLabel } from './asset-facet-labels';
import {
  ASSET_FLOWS,
  assetFlowAvailable,
  runAssetFlow,
  type AssetFlowEntry,
} from './asset-flows';
import { AssetIpSafetyDialog } from './asset-ip-safety-dialog';
import { AssetShareMenu } from './asset-share-menu';
import { AudioWaveform } from './audio-waveform';
import { isPromptHiddenTool } from './data';
import {
  CREATE_MODEL_DECOR,
  CREATE_MODEL_PRESENTATION,
  UPSCALE_MODEL_PRESENTATION,
  variantParentOf,
  VARIATION_MODEL_PRESENTATION,
} from './model-decor';
import { toolHref } from './routes';

/**
 * 资产详情弹层(Lightbox)—— 。
 *
 * ## 一、为什么是 Radix Dialog,而不是 suite 目录现有的「弹层」写法
 *
 * suite 目录今天那几个自称弹层的东西(`model-selector` / `image-history-dialog`)
 * 其实是非模态内联面板,`role="dialog"` 是错标的:全目录零 Escape、零焦点陷阱、
 * 关闭后焦点也不归还。详情弹层是第一个真·全视口模态 —— 它盖住整个资产库,
 * 用户必须能 Esc 退出、Tab 不能跑到背后的卡片上去、关掉之后焦点要回到那张卡。
 * 这三条不是可选项,所以走 `components/ui/dialog.tsx`(Radix,已随 `sign-modal`
 * 进了每个 (app) 路由的 bundle,零新增体积)。`role="dialog"` + `aria-modal` +
 * 焦点陷阱 + 焦点归还全部由 Radix 提供,本文件不自己实现任何一条。
 *
 * ## 二、媒体区永不出现 spinner
 *
 * `useAssetDetail` 的契约是「打开与翻页都用手上的 `AssetLibraryItem` 整屏渲染,
 * detail 回来之后只补 REFERENCES / SETTINGS」。所以这里的分支判据是 `item`
 * 有没有,而**不是** `loading` —— 用后者会在每次翻页时把用户已经看到的图闪掉
 * 一次。唯一没有 `item` 的路径是深链/刷新(列表还没到手),那时给一块静止的
 * 占位面板,仍然不给 spinner。
 *
 * ## 三、REFERENCES 的 `null` 与 `[]` 在这里都隐藏,但绝不合并
 *
 * hook 已经把 wire 三态原样透传(`null` = 无从得知的老数据;`[]` = 已知这次
 * 生成没用参考图;非空 = 渲染)。两者今天的 UI 表现完全一样,于是「合并成一个
 * `hasReferences` 布尔」看起来永远是对的 —— 直到将来想给「无从得知」补一句
 * 「这条产物早于参考图留档」,那时两者已经再也分不出来了。所以下面的判据写成
 * `detailLoaded && references !== null && references.length > 0` 三段,
 * **不许**在本文件里揉成 `references?.length`。
 *
 * ## 四、三处降级里有两处已经补齐(2026-08-15)
 *
 * - **IP Safety(🛡)接上了**:`/api/assets/ip-scan` 真的会拿视觉模型扫,收费,
 *   结论落库复用。位置按实测在 ↗ 与 📁 之间。
 * - **分享(↗)与 Save to Brand Kit(🖼)接上了**:前者是三档可见性菜单
 *   (`asset-share-menu.tsx`)+ 公开页 `/share/{slug}`;后者写 `brand_kit_item`,
 *   在 `/brand-kit` 页看得到。两个钮不再是 `aria-disabled` 占位。
 * - **仍然降级的一处**:`Audio On` 与视频的 p 制分辨率不出 chip ——
 *   `media_asset` 没有音轨字段,而 `ResolutionLabel` 是按长边的**图片**档位
 *   (640×360 套进来会被标成 `1K`)。用户拿 SETTINGS 复现自己的生成参数,
 *   一个错的比一个缺的伤害大得多。
 *
 * ## 五、e2e 地雷(方案 §3.7,改动前先读那张表)
 *
 * 零 `role="alert"`(仓库已有三处未 scope 的 `getByRole('alert')` 会互撞)、
 * 零 `role="option"`、零 `<a>`/`next/link`(动作列与主按钮全是 `<button>` +
 * `router.push`,否则会撞 `image-suite.spec.ts:42` 的九张工具卡断言)、
 * 唯一的 heading 是 sr-only 的 `Asset details`(绝不叫 `Image`),
 * 四个分区名 PROMPT / REFERENCES / SETTINGS / ASSET ID 一律用 `<p>` 小字。
 */

/** 每次渲染 `new Set()` 会让子组件的 props 每帧变新。 */
const NO_IDS: ReadonlySet<string> = new Set<string>();

/** 主按钮。:图片与编辑产物都是 `Edit Image`。 */
const PRIMARY_ACTION: AssetFlowEntry = {
  label: 'Edit Image',
  kind: 'source',
  toolSlug: 'edit-image',
};

/**
 * 动作列词表 —— 就是 `asset-flows.ts` 那份 `ASSET_FLOWS` 减去主按钮。
 *
 * (新增一个跨工具入口时,只改了其中一处不会报错,只是详情弹层里少一项)。
 * 减的是 `toolSlug`(标识)而不是 label 文案 —— 文案改了这里照样能对上。
 *
 * `Check IP Safety` 两份表里本来就都没有:见文件头注 §四。
 */
export const ASSET_DETAIL_ACTIONS: readonly AssetFlowEntry[] =
  ASSET_FLOWS.filter((entry) => entry.toolSlug !== PRIMARY_ACTION.toolSlug);

/** 动作标签 → `asset-detail-action-{slug}` 的后缀。 */
function actionTestId(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

/**
 * 手写而不是 `toLocaleString()`:后者在 en-US 下给的是 `8/6/2026, 1:05:06 AM`
 * (多一个逗号、12 小时制、小时不补零),而在别的 locale 下连日月顺序都会换。
 * 这一行是用户用来对齐自己生成记录的时间戳,格式必须与运行环境无关。
 */
function formatCreationTime(epochMs: number): string {
  const at = new Date(epochMs);
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${at.getMonth() + 1}/${at.getDate()}/${at.getFullYear()} ` +
    `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`
  );
}

/** 时长 chip:`1s` / `45s` / `1:30`(实测短视频显示的就是 `1s`)。 */
function formatDurationChip(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * `←/→` 该不该被弹层吃掉。
 *
 * 输入框与 contenteditable 里方向键是移动光标;**`<video>`/`<audio>` 上方向键
 * 是快进快退** —— 后者最容易漏,漏了的表现是「点了播放器再按右键,视频没进度,
 * 反而跳到了下一条资产」。
 */
function isKeyboardTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    tag === 'VIDEO' ||
    tag === 'AUDIO'
  );
}

export interface AssetDetailDialogProps {
  /** 详情开在哪条资产。`null` = 关着 —— 视图态由调用方持有(方案 §3.2)。 */
  assetId: string | null;
  /** 当前列表(`useAssetLibrary().items`,已投影)。翻页序与计数分母都取它。 */
  items: readonly AssetLibraryItem[];
  /** 翻页落点:hook 只算「下一条是谁」,真正改 id 的是调用方。 */
  onNavigate: (assetId: string) => void;
  onClose: () => void;
  hasMore?: boolean;
  /** 不传 = 最后一张就是到底(`›` 不会亮着却点不动)。 */
  loadMore?: () => Promise<string[]>;
  /** 收藏。收的是**绝对目标态**,与 `mutations.setFavorite([id], value)` 同形。 */
  onToggleFavorite: (assetId: string, value: boolean) => void;
  /**
   * 删除(软隐藏)。toast + Undo 与「删完之后关弹层还是推进到邻居」都归调用方:
   * 批量条要弹的是同一条 Undo toast,那段逻辑只该有一份。
   */
  onDelete: (assetId: string) => void;
  /** 下载。走同源转发端点,由调用方接(跨域 `<a download>` 的文件名会被忽略)。 */
  onDownload: (item: AssetLibraryItem) => void;
  /**
   * 卡片 ⋮ 菜单的那一整包(labels/folders + 打标/移动/建集合回调)。给了才渲染
   * 信息栏里的 Add Label / Move to Folder 归属编辑;整包给或整包不给,不摊成
   * 五个新 prop —— 那是这包类型的设计初衷。
   */
  menuActions?: AssetCardMenuActions;
}

export function AssetDetailDialog({
  assetId,
  items,
  onNavigate,
  onClose,
  hasMore = false,
  loadMore,
  onToggleFavorite,
  onDelete,
  onDownload,
  menuActions,
}: AssetDetailDialogProps) {
  const router = useRouter();
  /*
   * ⛶ 的落点:把信息栏收起来、媒体独占整个弹层。
   *
   * 不用 Fullscreen API —— 那会把元素提到浏览器的全屏层里,Radix 的焦点陷阱与
   * 遮罩留在原来的层级上,Esc 于是变成「退出全屏」而不是「关闭弹层」,用户按
   * 两次才回得去。收信息栏是同一件事的诚实版本,且在测试环境里可判定。
   */
  const [expanded, setExpanded] = useState(false);
  /** 归属编辑的内联换屏:null = 两个入口钮;'label'/'folder' = 对应选择器。 */
  const [organize, setOrganize] = useState<AssetCollectionKind | null>(null);
  /** ↗ 的三档菜单。菜单按弹层几何定位,不需要这个钮的 rect。 */
  const [shareOpen, setShareOpen] = useState(false);
  const [ipSafetyOpen, setIpSafetyOpen] = useState(false);
  const [savingToKit, setSavingToKit] = useState(false);

  /** 🖼 Save to Brand Kit:请求与 toast 见 brand-kit-client。 */
  const saveToBrandKit = async (id: string) => {
    if (savingToKit) return;
    setSavingToKit(true);
    try {
      await saveAssetToBrandKit(id);
    } finally {
      setSavingToKit(false);
    }
  };

  const detail = useAssetDetail({
    assetId,
    items,
    onNavigate,
    hasMore,
    loadMore,
  });
  const {
    item,
    settings,
    references,
    detailLoaded,
    index,
    total,
    canPrev,
    canNext,
    loadingNext,
    goPrev,
    goNext,
  } = detail;

  const open = assetId !== null;

  /*
   * 关闭时把 ⛶ 收回来 —— 但判据是 `open` 本身,不是 `onOpenChange`:删除成功后
   * 调用方会直接把 `assetId` 置空,那条路径根本不经过 Radix 的回调,只在回调里
   * 复位的话,下次打开会诡异地停在「信息栏不见了」。
   *
   * 渲染期比对上一帧而不是写 useEffect:effect 里 setState 会先渲染一帧旧值再
   * 重渲染(用户看得到那一闪),还会撞 `react-hooks/set-state-in-effect`。这是
   * React 官方的「随 prop 变化调整 state」写法(先例:asset-collection-dialog)。
   * 翻页**不**复位:用户点开 ⛶ 就是想一路大图看下去。
   */
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open && expanded) setExpanded(false);
    // organize 同理只在关闭时复位;`‹ ›` 翻页不复位 —— 开着选择器逐张打标
    // 是正当工作流,checkedIds 跟着 item 自动换。
    if (!open && organize !== null) setOrganize(null);
    if (!open && shareOpen) setShareOpen(false);
  }

  /*
   * 分享菜单**必须**随翻页关掉(与 organize 相反):它显示的是「这一张」的
   * 可见性,留在屏幕上就会拿上一张的档位去写下一张。
   */
  const [shareAssetId, setShareAssetId] = useState(item?.id ?? null);
  if ((item?.id ?? null) !== shareAssetId) {
    setShareAssetId(item?.id ?? null);
    if (shareOpen) setShareOpen(false);
  }

  /** 当前资产的归属勾选态。翻页时 item 换,这两个 Set 跟着换。 */
  const labelIdSet = useMemo(
    () => (item ? new Set(item.labelIds) : NO_IDS),
    [item]
  );
  const folderIdSet = useMemo(
    () => (item?.folderId ? new Set([item.folderId]) : NO_IDS),
    [item]
  );

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${what} copied`);
    } catch {
      // 非安全上下文 / 用户拒权:clipboard 可能压根不存在。吞掉异常只会让
      // 按钮看起来没反应,所以如实说一句 —— 走 toast 而不是 role="alert"。
      toast.error(`Could not copy the ${what.toLowerCase()}`);
    }
  };

  /** 带参流转(asset-flows 的 handoff):目标工作台 mount 时回填这张图/参数。 */
  const runFlow = (entry: AssetFlowEntry) => {
    if (!item) return;
    // 先关再跳:留着一个模态跨路由,焦点陷阱会挂在已经卸载的树上。
    onClose();
    void runAssetFlow(item, entry).then((href) => {
      if (href) router.push(href);
    });
  };

  /*
   * SETTINGS 的取值规则,一句话:**detail 回来之前用列表项兜底,回来之后以
   * settings 为准**。于是这一块从打开的第一帧就有内容(型号、分辨率、创建时间
   * 列表项上本来就有),而不是先空一块再突然长出来。
   *
   * 注意这条规则只适用于 settings 这几个字段 —— 它们没有乐观补丁。收藏/标签/
   * 文件夹一律只认列表项,那是 hook 头注里「星星弹回」的入口。
   */
  const chips: string[] = [];
  if (item) {
    const modelSlug = settings ? settings.modelSlug : item.modelSlug;
    if (modelSlug) chips.push(modelChipLabel(modelSlug));
    if (settings?.aspectRatio) chips.push(settings.aspectRatio);
    const durationMs = settings ? settings.durationMs : item.durationMs;
    if (durationMs !== null && durationMs > 0) {
      chips.push(formatDurationChip(durationMs));
    }
    // 分辨率只对图片出:K 档是按长边的图片档位,视频套进来就是在撒谎(§7.2-5)。
    const resolution =
      item.kind === 'image'
        ? settings
          ? settings.resolutionLabel
          : item.resolutionLabel
        : null;
    if (resolution && shouldShowResolutionChip(modelSlug, resolution)) {
      chips.push(resolution);
    }
    chips.push(
      `Creation time: ${formatCreationTime(settings ? settings.createdAt : item.createdAt)}`
    );
  }

  // 三段判据缺一不可,理由见文件头注 §三。
  const visibleReferences: AssetReference[] =
    detailLoaded && references !== null && references.length > 0
      ? references
      : [];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // 只报「关」这一个意图,复位交给上面那段渲染期调整(两处都写会分叉)。
        if (!next) onClose();
      }}
    >
      <DialogContent
        data-testid="asset-detail"
        showCloseButton={false}
        overlayClassName="bg-[rgba(9,9,10,0.86)] backdrop-blur-[6px]"
        className="flex h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-[1240px] flex-col gap-0 overflow-hidden rounded-[20px] border-[rgba(214,225,255,0.1)] bg-[#131415] p-0 text-[#edeef0] sm:max-w-[1240px]"
        /*
         * `←/→` 挂在 DialogContent 上而**不是** document:挂 document 的话,
         * 弹层关掉后监听还在,资产库背后的方向键会莫名其妙地翻页;而且同页
         * 若开着第二个弹层,两个监听会同时响应。
         */
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          if (isKeyboardTextTarget(event.target)) return;
          event.preventDefault();
          if (event.key === 'ArrowLeft') goPrev();
          else goNext();
        }}
      >
        <DialogTitle className="sr-only">Asset details</DialogTitle>
        <DialogDescription className="sr-only">
          {/* 隐 prompt 工具(multi-view)连无障碍描述也不带内部指令。 */}
          {item && !isPromptHiddenTool(item.toolSlug)
            ? (item.prompt ?? 'No prompt recorded')
            : 'No prompt recorded'}
        </DialogDescription>

        {/* 翻页时焦点不动,变化只靠这一句播报(方案 §3.8)。 */}
        <p
          data-testid="asset-detail-counter"
          aria-live="polite"
          className="sr-only"
        >
          {index >= 0 ? `Asset ${index + 1} of ${total}` : ''}
        </p>

        <div className="flex shrink-0 items-center justify-end gap-1 border-b border-white/[0.06] px-3 py-2">
          <DetailToolbarButton
            testId="asset-detail-expand"
            label={expanded ? 'Show details' : 'Expand media'}
            pressed={expanded}
            onClick={() => setExpanded((current) => !current)}
            icon={expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          />
          <DetailToolbarButton
            testId="asset-detail-delete"
            label="Delete"
            disabled={!item}
            onClick={item ? () => onDelete(item.id) : undefined}
            icon={<Trash2 size={16} />}
          />
          <DetailToolbarButton
            testId="asset-detail-share"
            label="Share"
            expanded={shareOpen}
            disabled={!item}
            onClick={item ? () => setShareOpen((open) => !open) : undefined}
            icon={<Share2 size={16} />}
          />
          {PROMPT_ASSISTANCE_AVAILABLE && (
            <DetailToolbarButton
              testId="asset-detail-ip-safety"
              label="Check IP Safety"
              disabled={!item}
              onClick={item ? () => setIpSafetyOpen(true) : undefined}
              icon={<ShieldCheck size={16} />}
            />
          )}
          <DetailToolbarButton
            testId="asset-detail-brandkit"
            label="Save to Brand Kit"
            disabled={!item || savingToKit || item.kind !== 'image'}
            title={
              item && item.kind !== 'image'
                ? 'Only images can be saved to Brand Kit.'
                : undefined
            }
            busy={savingToKit}
            onClick={item ? () => void saveToBrandKit(item.id) : undefined}
            icon={<OaBrandKit size={16} />}
          />
          <DetailToolbarButton
            testId="asset-detail-favorite"
            label={
              item?.favorite ? 'Remove from favorites' : 'Add to favorites'
            }
            pressed={item?.favorite ?? false}
            disabled={!item}
            onClick={
              item ? () => onToggleFavorite(item.id, !item.favorite) : undefined
            }
            icon={
              <OaStar
                size={16}
                className={item?.favorite ? 'opacity-100' : ''}
              />
            }
          />
          <DetailToolbarButton
            testId="asset-detail-download"
            label="Download"
            disabled={!item}
            onClick={item ? () => onDownload(item) : undefined}
            icon={<OaDownload size={16} />}
          />
          <DialogClose asChild>
            <button
              type="button"
              data-testid="asset-detail-close"
              aria-label="Close"
              className="ml-1 flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#edeef0] transition-colors hover:bg-white/10"
            >
              <OaCloseBold size={16} />
            </button>
          </DialogClose>
        </div>

        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* 媒体区。`‹ ›` 贴在两侧边缘垂直居中。 */}
          <div className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center bg-[#0b0c0d] p-4 lg:p-8">
            <NavButton
              testId="asset-detail-prev"
              label="Previous asset"
              side="left"
              disabled={!canPrev}
              onClick={goPrev}
            />
            <AssetMedia
              item={item}
              /*
               * 预览渲染器是 CompareSliderPreview(itemOne = job 输入里的源
               * 图)。我们这类 job 的 input.imageUrls[0] 就是源图,详情端点
               * 把它投影成 references[0];详情没回来/老数据(null)时回落
               * 平图,不编造一张「前」。
               */
              beforeUrl={
                item?.toolSlug === 'image-upscale' &&
                visibleReferences.length > 0
                  ? visibleReferences[0].url
                  : null
              }
            />
            <NavButton
              testId="asset-detail-next"
              label="Next asset"
              side="right"
              disabled={!canNext}
              busy={loadingNext}
              onClick={goNext}
            />
          </div>

          {/* 信息栏。⛶ 展开时整条收起,媒体独占弹层。 */}
          {!expanded && (
            <div className="min-h-0 w-full shrink-0 overflow-y-auto border-t border-white/[0.06] p-5 lg:w-[380px] lg:border-t-0 lg:border-l">
              {item ? (
                <>
                  {/*
                    multi-view 这类面的 prompt 是我们的内部指令(90 词九宫格
                    —— PROMPT 段与 Copy prompt 整段不出,判据按 tool 不按
                    内容(isPromptHiddenTool)。
                  */}
                  {!isPromptHiddenTool(item.toolSlug) && (
                    <>
                      <SectionLabel>
                        PROMPT
                        <CopyButton
                          testId="asset-detail-copy-prompt"
                          label="Copy prompt"
                          disabled={!item.prompt}
                          onClick={() => void copy(item.prompt ?? '', 'Prompt')}
                        />
                      </SectionLabel>
                      <p className="mt-1.5 text-[13px] leading-5 whitespace-pre-wrap text-[#edeef0]">
                        {item.prompt ?? 'No prompt recorded'}
                      </p>
                    </>
                  )}

                  {visibleReferences.length > 0 && (
                    <div data-testid="asset-detail-references" className="mt-5">
                      <SectionLabel>REFERENCES</SectionLabel>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {visibleReferences.map((reference, position) => (
                          <ReferenceThumb
                            key={`${reference.url}-${position}`}
                            reference={reference}
                            // 只有「这条参考图就在当前列表里」才让它点得开:
                            // 跳到一条不在列表里的资产,`‹ ›` 会双双置灰,用户
                            // 就困在一个回不去的详情里了。
                            navigable={
                              reference.kind === 'asset' &&
                              items.some((row) => row.id === reference.assetId)
                            }
                            onOpen={onNavigate}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  <div data-testid="asset-detail-settings" className="mt-5">
                    <SectionLabel>SETTINGS</SectionLabel>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {chips.map((chip) => (
                        <span
                          key={chip}
                          className="rounded-[8px] bg-white/[0.06] px-2 py-1 text-[12px] text-[#b0b4ba]"
                        >
                          {chip}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-5">
                    <SectionLabel>
                      ASSET ID
                      <CopyButton
                        testId="asset-detail-copy-id"
                        label="Copy asset ID"
                        onClick={() => void copy(item.id, 'Asset ID')}
                      />
                    </SectionLabel>
                    <p className="mt-1.5 font-mono text-[12px] break-all text-[#9ba1a6]">
                      {item.id}
                    </p>
                  </div>

                  {/*
                    归属编辑(Add Label / Move to Folder),放 image-only 块**之外**:

                    形态是**内联换屏**(照卡片 ⋮ 菜单的既定形态),不用
                    `AssetCollectionPickerPopover`:DialogContent 恒带 translate
                    transform,是 fixed 后代的包含块,视口坐标锚定的浮层进来会
                    整体偏移。信息栏自带滚动,普通文档流零定位风险。
                  */}
                  {menuActions && (
                    <div className="mt-5" data-testid="asset-detail-organize">
                      {organize === null ? (
                        <div className="flex flex-col">
                          <OrganizeEntryButton
                            testId="asset-detail-add-label"
                            label="Add Label"
                            icon={OaLabel}
                            onClick={() => setOrganize('label')}
                          />
                          <OrganizeEntryButton
                            testId="asset-detail-move-folder"
                            label="Move to Folder"
                            icon={OaFolder}
                            onClick={() => setOrganize('folder')}
                          />
                        </div>
                      ) : (
                        <div
                          onKeyDown={(event) => {
                            /*
                             * `←` 在选择器里是「退回入口」(菜单惯例),必须
                             * stopPropagation,否则会被 DialogContent 当成
                             * 「上一张资产」;`→` 同理拦下防误翻页。
                             */
                            if (event.key === 'ArrowLeft') {
                              event.preventDefault();
                              event.stopPropagation();
                              setOrganize(null);
                              return;
                            }
                            if (event.key === 'ArrowRight') {
                              event.stopPropagation();
                              return;
                            }
                            handleMenuArrowKeys(event);
                          }}
                        >
                          <AssetCollectionPicker
                            testId="asset-detail-collection-picker"
                            backTestId="asset-detail-collection-back"
                            collection={
                              organize === 'label'
                                ? menuActions.labels
                                : menuActions.folders
                            }
                            checkedIds={
                              organize === 'label' ? labelIdSet : folderIdSet
                            }
                            onToggle={
                              organize === 'label'
                                ? (taxon, next) =>
                                    menuActions.onToggleLabel(
                                      item,
                                      taxon.id,
                                      next
                                    )
                                : // 单属:点掉已勾选的那个就是移出文件夹。
                                  (taxon, next) =>
                                    menuActions.onMoveToFolder(
                                      item,
                                      next ? taxon.id : null
                                    )
                            }
                            onCreateNew={() =>
                              menuActions.onCreateCollection(organize)
                            }
                            onBack={() => setOrganize(null)}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/*
                    动作列与主按钮**只对图片渲染**。
                    整份词表(`ASSET_FLOWS`)是图片域的跨工具入口 ——
                    Expand image / Upscale image / Change camera angle…
                    对一段 mp3 或一条 mp4 全都无从谈起,主按钮更离谱:
                    给音频资产摆一个 `Edit Image`,点下去会把用户扔进图片编辑器。
                    仓库现在没有任何视频/音频工具,所以正确的做法是**什么都不给**,
                    而不是给一列点了会跑偏的入口。等有了对应工具再按 kind 分表。
                    (卡片上的 `Use ⌄` 菜单自 #117 起同样按 kind 全禁 ——
                    `asset-flows.ts` 的 `assetFlowAvailable` 对非图片一律 false,
                  */}
                  {item.kind === 'image' && (
                    <>
                      <div className="mt-5 flex flex-col">
                        {ASSET_DETAIL_ACTIONS.map((action) => {
                          const available = assetFlowAvailable(item, action);
                          return (
                            <button
                              key={action.label}
                              type="button"
                              data-testid={`asset-detail-action-${actionTestId(action.label)}`}
                              disabled={!available}
                              title={
                                available ? undefined : 'Not available yet'
                              }
                              onClick={
                                available ? () => runFlow(action) : undefined
                              }
                              className={`rounded-[10px] px-2.5 py-2 text-left text-[13px] transition-colors ${
                                available
                                  ? 'cursor-pointer text-[#edeef0] hover:bg-white/[0.06]'
                                  : 'cursor-not-allowed text-[#5c6166]'
                              }`}
                            >
                              {action.label}
                            </button>
                          );
                        })}
                      </div>

                      {isToolAvailable(PRIMARY_ACTION.toolSlug!) && <button
                        type="button"
                        data-testid="asset-detail-primary"
                        onClick={() => runFlow(PRIMARY_ACTION)}
                        className="mt-4 h-10 w-full cursor-pointer rounded-[12px] bg-[#edeef0] text-[14px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
                      >
                        {PRIMARY_ACTION.label}
                      </button>}
                    </>
                  )}
                </>
              ) : (
                /*
                 * 只有深链/刷新会走到这里(列表项不在手,详情又没取回来)。
                 * 不渲染 hook 给的 `error` 字符串 —— 那句是中文,而 /suite/* 是
                 * 用 aria-live 而不是 role="alert":仓库已有三处未 scope 的
                 * `getByRole('alert')`,再加一处会互撞(方案 §3.7)。
                 */
                <p aria-live="polite" className="text-[13px] text-[#9ba1a6]">
                  {detail.notFound
                    ? 'This asset is no longer available.'
                    : detail.unauthenticated
                      ? 'Sign in to view this asset.'
                      : detail.error
                        ? 'Could not load this asset. Close and try again.'
                        : ''}
                </p>
              )}
            </div>
          )}
        </div>

        {/*
          分享菜单。它是 `DialogContent` 的 absolute 子节点(位置固定在工具条
          正下方右对齐)——**不能**走 `AssetAnchoredPopover` 那个 fixed 底座:
          DialogContent 自身 fixed + overflow:hidden,会把 fixed 后代裁掉,
          生产实测 Copy 按钮整个落在可视区外(详见 asset-share-menu.tsx 头注)。
          开关态由这里持有:关就别渲染。`item &&` 是因为深链未取回时那个钮
          本来就 disabled。
        */}
        {shareOpen && item && (
          <AssetShareMenu
            assetId={item.id}
            onClose={() => setShareOpen(false)}
          />
        )}
      </DialogContent>

      {/*
        IP 扫描弹层是**兄弟**而不是 DialogContent 的子节点:它自己是一个
        Radix Dialog,嵌在另一个 Dialog 的内容里会让两层焦点陷阱互相抢,
        Esc 也会一次关掉两层。
      */}
      {item && (
        <AssetIpSafetyDialog
          assetIds={[item.id]}
          open={ipSafetyOpen}
          onOpenChange={setIpSafetyOpen}
        />
      )}
    </Dialog>
  );
}

/** 分区名。规格里是小字全大写;用 `<p>` 不用 h1~h6(方案 §3.7 的地雷表)。 */
function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center justify-between text-[11px] font-semibold tracking-[0.08em] text-[#696e77]">
      {children}
    </p>
  );
}

/** 归属编辑的入口行(Add Label / Move to Folder),几何照动作列那套。 */
function OrganizeEntryButton({
  testId,
  label,
  icon: Icon,
  onClick,
}: {
  testId: string;
  label: string;
  icon: (props: { size?: number; className?: string }) => React.ReactElement;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className="flex cursor-pointer items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-[13px] text-[#edeef0] transition-colors hover:bg-white/[0.06]"
    >
      <Icon size={16} className="text-[#9ba1a6]" />
      {label}
      <ChevronRight size={14} className="ml-auto text-[#696e77]" />
    </button>
  );
}

function CopyButton({
  testId,
  label,
  disabled = false,
  onClick,
}: {
  testId: string;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex size-6 items-center justify-center rounded-[6px] transition-colors ${
        disabled
          ? 'cursor-not-allowed text-[#40454a]'
          : 'cursor-pointer text-[#9ba1a6] hover:bg-white/10 hover:text-[#edeef0]'
      }`}
    >
      <Copy size={13} />
    </button>
  );
}

/**
 * 顶部工具条的一个钮。
 *
 * `note` 与 `disabled` 是两种不同的「不能用」:前者是**本轮不做**的能力
 * ——渲染、可聚焦、`aria-disabled` + title 说明白;后者是当前没有资产可
 * 操作(深链还没取回来),那是真的没有对象,用 `disabled`。分享 / Brand Kit
 * 曾经是前者,2026-08-15 起两个都是真能力,`note` 眼下没有使用者但保留
 * ——下一个「摆着但没接」的钮会需要它,而删掉它的代价是那时又发明一次。
 *
 */
function DetailToolbarButton({
  testId,
  label,
  icon,
  pressed,
  expanded,
  busy = false,
  disabled = false,
  note,
  title,
  onClick,
}: {
  testId: string;
  label: string;
  icon: ReactNode;
  pressed?: boolean;
  /** 只在这个钮真的会打开浮层时传,否则不渲染 `aria-expanded`。 */
  expanded?: boolean;
  busy?: boolean;
  disabled?: boolean;
  note?: string;
  /** 置灰原因(不同于 `note`:不让按钮变成 inert,只补 tooltip)。 */
  title?: string;
  onClick?: () => void;
}) {
  const inert = note !== undefined;
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      aria-pressed={pressed}
      aria-haspopup={expanded === undefined ? undefined : 'menu'}
      aria-expanded={expanded}
      aria-busy={busy || undefined}
      aria-disabled={inert || undefined}
      disabled={disabled}
      title={note ?? title}
      onClick={inert ? undefined : onClick}
      className={`flex size-8 items-center justify-center rounded-[8px] transition-colors ${
        inert || disabled
          ? 'cursor-not-allowed text-[#5c6166]'
          : pressed || expanded
            ? 'cursor-pointer bg-[rgba(217,237,254,0.15)] text-[#edeef0]'
            : 'cursor-pointer text-[#edeef0] hover:bg-white/10'
      }`}
    >
      {busy ? <Loader2 size={16} className="animate-spin" /> : icon}
    </button>
  );
}

/** `‹` / `›`。到边界置灰;续页在飞时 `›` 打 `aria-busy`(此时已 disabled)。 */
function NavButton({
  testId,
  label,
  side,
  disabled,
  busy = false,
  onClick,
}: {
  testId: string;
  label: string;
  side: 'left' | 'right';
  disabled: boolean;
  busy?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={onClick}
      className={`absolute top-1/2 z-10 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 transition-colors ${
        side === 'left' ? 'left-2' : 'right-2'
      } ${
        disabled
          ? 'cursor-not-allowed text-[#4a4f55]'
          : 'cursor-pointer text-[#edeef0] hover:bg-black/80'
      }`}
    >
      {side === 'left' ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
    </button>
  );
}

/**
 * 媒体区。四种形态各渲染各的,**没有 spinner 分支**(头注 §二)。
 *
 * 音频与 3d 走原生控件 / 缩略图:前者 `<audio controls>` 已经是键盘可达且带
 * 进度条的完整播放器,自己写一个只会少掉一半可访问性;后者按契约只出缩略图,
 * 点云本身本轮不渲染。
 */
function AssetMedia({
  item,
  beforeUrl,
}: {
  item: AssetLibraryItem | null;
  /** 前后对比滑块的「前」图(仅超分产物,详情 references 提供);null = 平图。 */
  beforeUrl?: string | null;
}) {
  if (!item) {
    /*
     * 深链/刷新时列表项不在手。给一块静止的占位面板而不是 spinner:
     * 转圈会在正常路径(有列表项)上被误当成常态,而那条路径永远不该出现它。
     */
    return (
      <div
        data-testid="asset-detail-media"
        aria-busy="true"
        className="size-full rounded-[12px] bg-white/[0.03]"
      />
    );
  }

  if (item.kind === 'video') {
    return (
      <video
        data-testid="asset-detail-media"
        src={item.url}
        poster={item.thumbUrl ?? undefined}
        controls
        playsInline
        preload="metadata"
        className="max-h-full max-w-full rounded-[12px]"
      />
    );
  }

  if (item.kind === 'audio') {
    return (
      <div
        data-testid="asset-detail-media"
        className="flex w-full max-w-[520px] flex-col gap-4 rounded-[16px] bg-[linear-gradient(160deg,#1a1113,#101112)] p-6"
      >
        {/* 与网格卡同一个 seed(asset id)——同一段声音在两处必须是同一个形状,
            否则点开详情会像换了一个资产。 */}
        <AudioWaveform seed={item.id} bars={44} className="h-[120px] w-full" />
        <p className="text-[14px] leading-6 text-[#edeef0]">
          {item.prompt ?? 'Untitled'}
        </p>
        {/* 无 <track>:生成式音频没有字幕轨也没有可用文本源,prompt 已在上方
            以文本呈现。若日后开了 jsx-a11y/media-has-caption,这里连同上面那个
            <video> 一起要给例外,而不是编一条空字幕。 */}
        <audio src={item.url} controls preload="metadata" className="w-full" />
      </div>
    );
  }

  // 拿得到源图才升级成滑块 —— 老数据/详情未回来时仍是平图。
  if (item.kind === 'image' && beforeUrl) {
    return <CompareSliderMedia before={beforeUrl} item={item} />;
  }

  // image 与 3d 都只出一张位图(3d 按契约不渲染点云本身)。
  return (
    <div
      data-testid="asset-detail-media"
      className="relative size-full min-h-0"
    >
      {/*
       * 详情大图**恒走原件**。此前写 `thumbUrl ?? url` 是安全的 —— 那时
       * thumb_r2_key 没有任何写入方,thumbUrl 恒 null,永远落到 url;缩略图
       * 一上线(边缘变换,见 shared/lib/media-transform.ts),这个回落就变成
       * 画质回退:用户点开看细节,拿到的却是 640 档缩略图放大到 60vw。
       */}
      <Image
        src={item.url}
        // 隐 prompt 工具的 alt 不带内部指令(与卡片 alt 同一判据)。
        alt={isPromptHiddenTool(item.toolSlug) ? '' : (item.prompt ?? '')}
        fill
        unoptimized
        sizes="(max-width: 1024px) 100vw, 60vw"
        className="object-contain"
      />
    </div>
  );
}

/**
 * 前后对比滑块(超分产物专属预览)。
 *
 * (ReactCompareSlider:itemOne = 源图 alt="Before"、itemTwo = 结果图
 * alt="After",都 object-contain)。这里自绘同形态:两层 contain 位图叠放,
 * 上层(Before)用 clip-path 裁到分割线左侧,分割线可拖(pointer capture,
 * 竖线 + 圆钮),也可聚焦后用 ←/→ 步进 —— 超分与否一眼可比,不必开两个
 * 标签页对照。前后两图同比例(超分不改画幅),contain 之后逐像素对得上。
 */
function CompareSliderMedia({
  before,
  item,
}: {
  before: string;
  item: AssetLibraryItem;
}) {
  const [position, setPosition] = useState(50);
  const [dragging, setDragging] = useState(false);

  const positionFromEvent = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const next = ((event.clientX - rect.left) / rect.width) * 100;
    setPosition(Math.min(100, Math.max(0, next)));
  };

  return (
    <div
      data-testid="asset-detail-media"
      className="relative size-full min-h-0 cursor-ew-resize touch-none select-none"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
        positionFromEvent(event);
      }}
      onPointerMove={(event) => {
        if (dragging) positionFromEvent(event);
      }}
      onPointerUp={(event) => {
        setDragging(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }}
      onPointerCancel={() => setDragging(false)}
    >
      <Image
        src={item.url}
        alt="After"
        fill
        unoptimized
        sizes="(max-width: 1024px) 100vw, 60vw"
        className="object-contain"
      />
      {/* Before 层裁到分割线左侧;右缘裁掉 (100−p)%。 */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
      >
        <Image
          src={before}
          alt="Before"
          fill
          unoptimized
          sizes="(max-width: 1024px) 100vw, 60vw"
          className="object-contain"
        />
      </div>
      {/* 分割线 + 圆钮。键盘:←/→ 各走 5%。 */}
      <div
        className="pointer-events-none absolute inset-y-0 z-10 w-[2px] -translate-x-1/2 bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.5)]"
        style={{ left: `${position}%` }}
      >
        <button
          type="button"
          aria-label="Compare before and after"
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') {
              event.preventDefault();
              setPosition((value) => Math.max(0, value - 5));
            } else if (event.key === 'ArrowRight') {
              event.preventDefault();
              setPosition((value) => Math.min(100, value + 5));
            }
          }}
          className="pointer-events-auto absolute top-1/2 left-1/2 flex size-8 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full bg-white text-[#101112] shadow-[0_2px_8px_rgba(0,0,0,0.4)]"
        >
          <ChevronLeft size={12} className="-mr-0.5" />
          <ChevronRight size={12} className="-ml-0.5" />
        </button>
      </div>
    </div>
  );
}

/**
 * 一张参考图。
 *
 * `kind` 这个判别值的全部意义就是**点不点得开**:`upload` 是一次性上传件,
 * 它从没变成 media_asset 行,点开也没有详情可给。这里再叠一道「而且它得在
 * 当前列表里」——理由见调用处的注释。
 */
function ReferenceThumb({
  reference,
  navigable,
  onOpen,
}: {
  reference: AssetReference;
  navigable: boolean;
  onOpen: (assetId: string) => void;
}) {
  const src =
    reference.kind === 'asset'
      ? (reference.thumbUrl ?? reference.url)
      : reference.url;

  const thumb = (
    <Image
      src={src}
      alt=""
      fill
      unoptimized
      sizes="72px"
      className="object-cover"
    />
  );

  if (!navigable || reference.kind !== 'asset') {
    return (
      <span className="relative block size-[72px] overflow-hidden rounded-[10px] bg-[#0b0c0d]">
        {thumb}
      </span>
    );
  }

  return (
    <button
      type="button"
      data-testid={`asset-detail-reference-${reference.assetId}`}
      aria-label="Open reference asset"
      onClick={() => onOpen(reference.assetId)}
      className="relative block size-[72px] cursor-pointer overflow-hidden rounded-[10px] bg-[#0b0c0d] transition-opacity hover:opacity-80"
    >
      {thumb}
    </button>
  );
}

/**
 * 型号标签:Mode / Format 组合家族(LQW-56)一律显示父条展示名 —— 影子条
 * 出的图(recraft-v4-pro-vector)与父条自己出的图(recraft-v4)同名,不露
 * slug;其余模型走 facet 表,行为不变。
 */
export function modelChipLabel(slug: string): string {
  const parentId = variantParentOf(slug)?.parentId ?? slug;
  // 只有声明了 variants 的父条才走展示名表;别的模型保持 facet 表口径。
  if (parentId === slug && !CREATE_MODEL_DECOR[slug]?.variants) {
    // 先查三张展示表(Create / Variations / Upscale),查不到再退回 facet 表。
    const named = [
      ...CREATE_MODEL_PRESENTATION,
      ...VARIATION_MODEL_PRESENTATION,
      ...UPSCALE_MODEL_PRESENTATION,
    ].find((m) => m.canonicalModelId === slug);
    return named?.name ?? assetFacetLabel(slug);
  }
  const parent = CREATE_MODEL_PRESENTATION.find(
    (m) => m.canonicalModelId === parentId
  );
  return parent?.name ?? assetFacetLabel(parentId);
}

/**
 * 条目的模型:resolutionTiers 含该档才出(没设或为空即不出);影子条先换父条。
 * 查不到条目(Upscale / Variations 等别的表、未知 slug)保持修前行为,照出。
 */
export function shouldShowResolutionChip(
  modelSlug: string | null | undefined,
  label: string
): boolean {
  if (!modelSlug) return true;
  const parentId = variantParentOf(modelSlug)?.parentId ?? modelSlug;
  const decor = CREATE_MODEL_DECOR[parentId];
  if (!decor) return true;
  return (
    (decor.resolutionTiers as string[] | undefined)?.includes(label) ?? false
  );
}
