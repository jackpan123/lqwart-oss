'use client';

/**
 * Media tab、Shot/Scene 视图侧栏的 Assets 卡。
 *
 * ## 2026-09-06 第三批:换数据源
 *
 * 背后是 `GET /api/stories/{id}/resources?resourceType=image,video`,即这个
 * 故事**生成过的全部资产**:生成了还没挂上镜头的、还在跑的、失败的,全在。
 * 我们现在有了同款端点(`/api/director/stories/[id]/resources`),于是:
 * - `USED IN → Unused` 才第一次有真东西可选(旧口径只能判「不是激活版」);
 *   `failure.refundedCredits` 决定是 `Credits refunded` 还是
 *   `Generation failed`,**不是常量** —— 没退的单不许说退款;
 * - 失败格右上角是 `Retry`,真重投一单(见路由 POST 分支)。
 *
 * 音频行里;三份编辑器 DOM(timeline/shot/scene)里 `In Use` 出现 0 次。
 *
 * ## 2026-09-07:底栏 Upload 改成 Import Media(0080)
 *
 * **入池**(原件留在库里,story 池落一条新行),**不动故事板**。我们这边的
 * 等价物是 `{action:'import', assetIds}` → `director_story_resource`。旧实现
 * 「建一个镜头再把文件落成它的版本」已经撤掉:那条路会让一次导入凭空多出
 * 一个镜头,**改掉成片时长**。细节见下面 `importAssets` 的头注。
 *
 * 连带的一条:导入件进池之后,卡片菜单 `Add to scene ▸` 落版本前要**先探一次
 * 画幅/时长** —— 库里那条上传行三项全空,原样递下去会让时间线把 clip 兜底成
 * 5s。理由与做法见 `addToScene` 的头注。
 *
 * - 筛选行 `flex shrink-0 items-center gap-0.5 px-3`,三个药丸 `flex-1` 等宽
 * - 滚动容器 `min-h-0 flex-1 overflow-y-auto px-3 [scrollbar-gutter:stable]`
 * - 行 `grid w-full grid-cols-2 gap-0.5 pb-0.5`
 * - 卡 `aspect-160/90 rounded-[10px] border-2 border-transparent p-0.5`,
 *   hover 时内图收 `inset-[4px]` + 盖一层 `bg-black/20`
 * - 时长角标是**流内左下**的 16px 玻璃药丸(不是绝对定位),>60s 显示 M:SS
 */
import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';

import type { DirectorBoard, DirectorScene } from '@/shared/contracts/director';
import { cn } from '@/shared/lib/utils';

import {
  IconAddCircleBold,
  IconDownloadArrowBold,
  IconGalleryExportBold,
  IconRefreshArrowBold,
  IconSearchZoomInBold,
  IconTrashBold,
  IconVideoFill,
} from './director-panel-icons';
import {
  DirectorFilterPill,
  DirectorIconButton,
  DirectorPanelCellStatus,
  DirectorPanelEmptyState,
  DirectorPanelFooter,
  MediaGridSkeleton,
  PanelMediaViewer,
  PanelMoreMenu,
  type PanelMenuItem,
} from './director-panel-ui';
import { ImportMediaDialog, type ImportMediaItem } from './import-media-dialog';
import {
  filterPanelMediaItems,
  formatDurationCompact,
  numberedShots,
  PANEL_SOURCE_OPTIONS,
  PANEL_TYPE_OPTIONS,
  panelMediaItems,
  panelMediaItemsFromBoard,
  panelUsedInOptions,
  type PanelMediaItem,
} from './shot-media';
import {
  probeMediaMetadataFromUrl,
  type DirectorBoardApi,
  type ProbedMediaMetadata,
} from './use-director-board';
import type { DirectorResourcesApi } from './use-director-resources';

function MediaCard({
  item,
  locked,
  onPreview,
  onDownload,
  onAddToScene,
  onUseAsReference,
  onRemoveFromStory,
  onRetry,
  scenes,
}: {
  item: PanelMediaItem;
  locked?: boolean;
  onPreview: () => void;
  onDownload: () => void;
  onAddToScene?: (sceneId: string) => void;
  onUseAsReference?: () => void;
  /** 只有导入件给(判据在挂载点):移出池子 = 软删那条引用行,不动原件。 */
  onRemoveFromStory?: () => void;
  onRetry?: () => void;
  scenes: DirectorScene[];
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const pending = item.status === 'pending' || item.status === 'processing';
  const failed = item.status === 'failed';
  /* 还没出片 / 已失败的格子点开全屏只会是一片空白 —— 不给它可点的手感。 */
  const openable = !pending && !failed && Boolean(item.url);

  const menu: PanelMenuItem[] = [
    ...(onUseAsReference
      ? [
          {
            key: 'use-as-reference',
            label: 'Use as reference',
            icon: IconGalleryExportBold,
            onSelect: onUseAsReference,
          },
        ]
      : []),
    {
      key: 'full-screen',
      label: 'Full screen view',
      icon: IconSearchZoomInBold,
      onSelect: onPreview,
    },
    {
      key: 'download',
      label: 'Download',
      icon: IconDownloadArrowBold,
      onSelect: onDownload,
    },
    ...(onAddToScene && !locked
      ? [
          {
            key: 'add-to-scene',
            label: 'Add to scene',
            icon: IconAddCircleBold,
            items: scenes.map((scene, index) => ({
              key: scene.id,
              label: `Scene ${index + 1}`,
              onSelect: () => onAddToScene(scene.id),
            })),
          },
        ]
      : []),
    /* 放在最后一项:破坏性动作不该夹在 Download 和 Add to scene 中间被误点。 */
    ...(onRemoveFromStory && !locked
      ? [
          {
            key: 'remove-from-story',
            label: 'Remove from story',
            icon: IconTrashBold,
            onSelect: onRemoveFromStory,
          },
        ]
      : []),
  ];

  return (
    /*
     * 非法 HTML)—— 这里用 role=button + 键盘处理器补齐可达性。
     */
    <div
      role={openable ? 'button' : undefined}
      tabIndex={openable ? 0 : undefined}
      data-menu-open={menuOpen || undefined}
      onClick={openable ? onPreview : undefined}
      onKeyDown={
        openable
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onPreview();
              }
            }
          : undefined
      }
      className={cn(
        'group/media-card relative flex aspect-[160/90] flex-col items-start overflow-hidden',
        'rounded-[10px] border-2 border-transparent bg-[#090a0a] p-0.5',
        'transition-[border-color] duration-150',
        openable
          ? 'cursor-pointer hover:border-[rgba(214,225,255,0.12)] focus-visible:border-[#ff24c5] focus-visible:outline-none'
          : 'cursor-default',
        'data-[menu-open=true]:border-[#ff24c5]'
      )}
    >
      <div
        className={cn(
          'absolute inset-0 overflow-hidden rounded-[6px]',
          'transition-[inset,border-radius] duration-150',
          'group-hover/media-card:inset-[4px]',
          'group-data-[menu-open=true]/media-card:inset-[4px]'
        )}
      >
        {item.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.thumbnailUrl}
            alt=""
            draggable={false}
            loading="lazy"
            className="size-full object-cover"
          />
        ) : null}
        {item.status === 'pending' ||
        item.status === 'processing' ||
        item.status === 'failed' ? (
          /*
           * 退款字样跟着服务端算好的 `failure.refundedCredits` 走,**不是**
           * 失败就写死 —— 预留 HELD(还没结算)/ CAPTURED(真扣了、成功后
           * 不退)两种情况一分钱都没回来,罩上说「Credits refunded」就是
           * 一句关于钱的假话。**判据**与音频行 `AudioFailedRow` 同源(都读
           * `failure.refundedCredits`),但形态不同:音频行两行并存,画面格
           * 只写得下一句,所以是二选一 —— 详见 DirectorPanelCellStatus 头注。
           * 板上种子来的条目 `failure` 恒 null(shot-media.ts),正好也不会
           * 声称退款。
           */
          <DirectorPanelCellStatus
            status={item.status}
            refundedCredits={item.failure?.refundedCredits ?? null}
          />
        ) : null}
        <div
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-0 bg-black/20',
            'opacity-0 transition-opacity duration-150 ease-out',
            'group-hover/media-card:opacity-100',
            'group-data-[menu-open=true]/media-card:opacity-100'
          )}
        />
      </div>

      {item.resourceType === 'video' &&
      item.durationMs != null &&
      !pending &&
      !failed ? (
        <div className="relative flex flex-1 items-end gap-0.5">
          <div className="flex h-4 min-w-4 items-center gap-0.5 rounded-[4px] bg-black/40 px-1 shadow-[0_2px_4px_0_rgba(0,0,0,0.15)] backdrop-blur-[6px]">
            <IconVideoFill className="size-3 shrink-0 text-[rgba(255,255,255,0.85)]" />
            <span className="text-[11px] leading-4 font-semibold tracking-[0.1px] text-[rgba(255,255,255,0.85)]">
              {formatDurationCompact(item.durationMs)}
            </span>
          </div>
        </div>
      ) : null}

      {failed ? (
        onRetry ? (
          <div className="absolute top-1.5 right-1.5 z-20">
            <DirectorIconButton
              color="gray"
              icon={IconRefreshArrowBold}
              tooltip="Retry"
              onClick={(event) => {
                event.stopPropagation();
                onRetry();
              }}
            />
          </div>
        ) : null
      ) : (
        <PanelMoreMenu
          items={menu}
          onOpenChange={setMenuOpen}
          className={cn(
            'absolute top-1.5 right-1.5 z-10',
            'opacity-0 transition-opacity duration-150 ease-out',
            'group-hover/media-card:opacity-100',
            'group-data-[menu-open=true]/media-card:opacity-100',
            'has-[:focus-visible]:opacity-100'
          )}
        />
      )}
    </div>
  );
}

/**
 * 「Add to scene」落版本前还要不要先探一次源文件。
 *
 * 只看落版本真正会被读的那三项:宽高必须有(`versionAspectRatio()` 靠它),
 * 视频还要时长(时间线按它铺 clip)。齐了就别探 —— 内核产物本来就带
 * (executor 写 media_asset 时嗅过 mp4 头、时长跟着提交参数落库),白探一遍
 * 只是让用户多等一次媒体元数据下载。
 */
function needsProbe(item: PanelMediaItem): boolean {
  const meta = item.resourceMetadata;
  if (!meta?.width || !meta.height) return true;
  return item.resourceType === 'video' && !meta.duration;
}

export function DirectorPanelMediaLibrary({
  board,
  boardApi,
  resources,
  locked,
  isLoading,
  onGenerate,
  onUpload,
  onUseAsReference,
  generateTitle,
  uploadTitle,
}: {
  board: DirectorBoard | null;
  /**
   * 有它才写得动板:上传落成新镜头的版本、菜单里的 `Add to scene ▸` 都靠它。
   * 没有就两项都不长(不摆点不动的假钮)。
   */
  boardApi?: DirectorBoardApi;
  /**
   * 故事级资源库(`useDirectorStoryResources`)。示例壳这类只读面不传 ——
   * 那里没有故事级资源可列,退回「板上版本」也没意义,直接空列表。
   */
  resources?: DirectorResourcesApi;
  locked?: boolean;
  isLoading?: boolean;
  onGenerate?: () => void;
  /**
   * 外部接管这颗钮(壳自己有导入流时用它,如资产抽屉的 Media tab);没传
   * 但可写就走内置的 Import Media 弹层 → 入池(见 `importAssets`)。
   */
  onUpload?: () => void;
  onUseAsReference?: (item: PanelMediaItem) => void;
  generateTitle?: string;
  uploadTitle?: string;
}) {
  const [usedIn, setUsedIn] = useState('all');
  const [type, setType] = useState('all');
  const [source, setSource] = useState('all');
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);

  const shots = useMemo(() => numberedShots(board), [board]);
  /*
   * 有资源库就用资源库;没有(只读示例页)退回板上版本的投影 —— 不然
   * 示例页的 Assets 卡会整块空掉。
   */
  const allItems = useMemo(
    () =>
      resources
        ? panelMediaItems(resources.resources)
        : panelMediaItemsFromBoard(board),
    [resources, board]
  );
  const items = useMemo(
    () => filterPanelMediaItems(allItems, { usedIn, type, source }),
    [allItems, usedIn, type, source]
  );
  const usedInOptions = useMemo(() => panelUsedInOptions(shots), [shots]);
  const scenes = board?.scenes ?? [];
  const filtersOn = usedIn !== 'all' || type !== 'all' || source !== 'all';
  const storyId = board?.story.id ?? null;
  const canWrite = Boolean(boardApi) && !locked;
  const loading = isLoading || Boolean(resources?.isLoading);

  /**
   * 这个故事的素材池**(`{action:'import', assetIds}` → `director_story_resource`)。
   *
   * ## 这里**不许再 `createShot()`**
   *
   * 旧实现(`landFile`)是「建一个镜头 → 把文件落成它的版本」,理由是当时
   * 数据层装不下「入池但不挂镜头」。0080 建表之后那条理由没了,而它的代价
   * 一直都在:导入凭空多出一个镜头 = **改了成片时长**(时间线按镜头铺 clip)。
   * 等人挑,挂哪个镜头是下一步的事。要「选完直接挂到某个镜头」请走 Shot /
   * Scene / 版本墙那三个入口(它们调 `addVersionFromUrl`,不经过这里)。
   *
   * 失败**抛出去**:弹层约定「onSelect 抛错就不关」,用户能直接重选重试;
   * 静默 resolve 会把弹层关掉,看起来像加成功了。
   */
  const importAssets = useCallback(
    async (items: ImportMediaItem[]) => {
      if (!storyId || items.length === 0) return;
      setImporting(true);
      try {
        /* 网络层也走 catch→null:抛出去的话弹层只会静静留着,一句话都没有。 */
        const res = await fetch(`/api/director/stories/${storyId}/resources`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'import',
            assetIds: items.map((item) => item.assetId),
          }),
        }).catch(() => null);
        const payload = res
          ? ((await res.json().catch(() => null)) as {
              success?: boolean;
              data?: { imported?: string[]; skipped?: string[] };
            } | null)
          : null;
        if (!payload?.success) {
          /* 一条都没落时服务端才报错(部分成功仍是 200,见路由头注)。 */
          toast.error('Could not add those to the story.');
          throw new Error('director import failed');
        }
        const skipped = payload.data?.skipped ?? [];
        if (skipped.length > 0) {
          /* 部分成功照样入池,只是把没进来的那几条说清楚 —— 不回滚。 */
          toast.warning(
            `${skipped.length} ${skipped.length === 1 ? 'item is' : 'items are'} no longer available.`
          );
        }
        /* 池子的权威读面是 GET /resources(usedIn / Unused 档要它重算)。 */
        await resources?.reload();
      } finally {
        setImporting(false);
      }
    },
    [storyId, resources]
  );

  /**
   * 卡片菜单的 `Remove from story` —— 把**导入件**移出池子(软删)。
   *
   * 只对 `import:` 那一类可见(判据在挂载点)。它是
   * `director_story_resource.deleted_at` 唯一的写入方:没有它,一次误点
   * `Add 24 items` 就在这个故事的池子里永久留 24 条,而 `Unused` 档首当其冲。
   *
   * **不动原件**:库里那一份从来没被拷走过(0080 只建引用行),所以这里既不是
   * 删资产也不是删版本 —— 用户随时可以再从 Import Media 里把它加回来,那条
   * 部分唯一索引(只对活行生效)就是为这个来回而建的。
   *
   * 幂等,所以失败也只 toast 不抛:重放影响 0 行是服务端的预期路径(200)。
   */
  const removeFromStory = useCallback(
    async (item: PanelMediaItem) => {
      if (!storyId) return;
      const res = await fetch(`/api/director/stories/${storyId}/resources`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'remove',
          resourceIds: [item.resourceId],
        }),
      }).catch(() => null);
      const ok = res
        ? Boolean(
            ((await res.json().catch(() => null)) as { success?: boolean } | null)
              ?.success
          )
        : false;
      if (!ok) {
        toast.error('Could not remove that from the story.');
        return;
      }
      await resources?.reload();
    },
    [storyId, resources]
  );

  /**
   * 卡片菜单的 `Add to scene ▸` = 在目标场景新建一镜 + 把这份素材落成它的
   * 第一版。
   *
   * ## 落版本前必须先探一次(与另外三个入口同一条纪律)
   *
   * `addVersionFromUrl` 的 `resourceMetadata` **服务端原样落库、不回填**,
   * 调用方给什么就存什么。而 0080 之后池子里第一次有了「从全局资产库导入」
   * 的格子,库里那条上传件三项全空:`POST /api/assets/upload` 只按魔数嗅
   * 图片宽高(视频显式落 NULL),`recordUploadedAsset` 压根没有 duration_ms
   * 的写入方。于是导入快照只剩 `{mediaType:'video'}` → 读面回三个 null →
   * `panelMediaItems` 把它压成 `resourceMetadata: null` → 原样递进来就是一条
   * metadata 为 NULL 的版本行:时间线把 clip 兜底成 5s(生产实锤:7s 的件
   * 导出只剩 5s)、`versionAspectRatio()` 退回 `1 / 1` 把 16:9 排成方块。
   * Shot / Scene / Current Shot 那三个入口(`importToShot` / `attachToShot`)
   * 早就是先探再落,这颗菜单**不许**是例外。
   *
   * 探到的值**压过**快照:空的那一边正是库里那行(见上),不是相反。
   *
   * ## 探测与建镜头并发,不许串起来
   *
   * `probeMediaMetadataFromUrl` 最坏要等到 8s 超时才回。串在 createShot 前面
   * 是点下去八秒没动静(用户当没生效,再点一次 = 又一个空镜头);串在后面
   * 是一个空镜头在场景里挂八秒。两件事互不依赖,并发等于零额外延迟。
   */
  const addToScene = useCallback(
    async (item: PanelMediaItem, sceneId: string) => {
      const url = item.url;
      if (!boardApi || !url) return;
      const [probed, shotId] = await Promise.all([
        needsProbe(item)
          ? probeMediaMetadataFromUrl(url, item.resourceType)
          : Promise.resolve<ProbedMediaMetadata>({}),
        boardApi.createShot(sceneId),
      ]);
      if (!shotId) {
        toast.error('Could not add that to the scene.');
        return;
      }
      const ok = await boardApi.addVersionFromUrl(shotId, {
        type: item.resourceType,
        resourceUrl: url,
        resourceMetadata: {
          mediaType: item.resourceType,
          ...(item.resourceMetadata ?? {}),
          ...probed,
        },
      });
      if (!ok) {
        toast.error('Could not add that to the scene.');
        return;
      }
      /* 挂上镜头之后这一格要从 `Unused` 里消失。 */
      await resources?.reload();
    },
    [boardApi, resources]
  );

  return (
    <div className="flex h-full flex-col gap-2 overflow-x-hidden">
      <div className="flex shrink-0 items-center gap-0.5 px-3">
        <DirectorFilterPill
          options={usedInOptions}
          value={usedIn}
          onChange={setUsedIn}
        />
        <DirectorFilterPill
          options={[...PANEL_TYPE_OPTIONS]}
          value={type}
          onChange={setType}
          align="end"
        />
        <DirectorFilterPill
          options={[...PANEL_SOURCE_OPTIONS]}
          value={source}
          onChange={setSource}
          align="end"
        />
      </div>

      {loading && items.length === 0 ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-3">
          <MediaGridSkeleton />
        </div>
      ) : items.length === 0 ? (
        filtersOn ? (
          <p className="min-h-0 flex-1 py-6 text-center text-xs text-[#696e77]">
            No assets match the current filters.
          </p>
        ) : (
          <DirectorPanelEmptyState
            title="No media yet"
            description="Generate or upload media here, then add it to shots."
          />
        )
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 [scrollbar-gutter:stable]">
          <div className="grid w-full grid-cols-2 gap-0.5 pb-0.5">
            {items.map((item) => (
              <MediaCard
                key={item.resourceId}
                item={item}
                locked={locked}
                scenes={scenes}
                onPreview={() => setViewerId(item.resourceId)}
                onDownload={() => item.url && window.open(item.url, '_blank')}
                onRetry={
                  /* 只在服务端说得清「这一单能重投」时才画重试钮。 */
                  resources && item.failure?.retryable && item.jobId && !locked
                    ? () => {
                        const jobId = item.jobId as string;
                        if (retrying) return;
                        setRetrying(jobId);
                        void resources
                          .retry(jobId)
                          .then((next) => {
                            if (!next) {
                              toast.error(
                                'Could not retry that — try generating again.'
                              );
                            }
                          })
                          .finally(() => setRetrying(null));
                      }
                    : undefined
                }
                onAddToScene={
                  canWrite && boardApi && item.url
                    ? (sceneId) => void addToScene(item, sceneId)
                    : undefined
                }
                onUseAsReference={
                  onUseAsReference ? () => onUseAsReference(item) : undefined
                }
                onRemoveFromStory={
                  /*
                   * **只给导入件**(资源 id 带 `import:` 前缀)。生成件删不得
                   * (生成过就是生成过,失败三件套还要靠它),镜头版本与时间轴
                   * clip 各有各的删除入口 —— 一个菜单项做四件事的结果是每一件
                   * 都做不对。判据用前缀而不是 `source==='uploaded'`:第 2 段
                   * 那些上传上来的镜头版本也是 uploaded,它们不归这里管。
                   */
                  canWrite && storyId && item.resourceId.startsWith('import:')
                    ? () => void removeFromStory(item)
                    : undefined
                }
              />
            ))}
          </div>
        </div>
      )}

      <DirectorPanelFooter
        onGenerate={onGenerate}
        onUpload={
          onUpload ??
          (canWrite && storyId ? () => setImportOpen(true) : undefined)
        }
        disabled={locked || importing}
        generateTitle={generateTitle}
        uploadTitle={uploadTitle ?? 'Import media into this story'}
      />

      {/*
       * `max` 取契约上限(24)= 服务端一次能收的条数;弹层 >1 就自动出
       * 「{n} selected / Add n items」底部条。`defaultMediaType='video'` +
       */}
      {/*
       * 此前这里传 24,弹层就会渲出多选那一套(底栏 65px + 每格压暗层 + 勾选框),
       * (头 56 + 内容层 644.391),1+56+644.391+1 = 702.391 严丝合缝,底下再放不下
       * 任何东西;卡的五层里也没有压暗层与勾选框。
       *
       * 光凭「这一面没有」还不能定 —— 也许别的入口才是多选。所以又回它的 chunk
       * 源码数了一遍 `ImportMediaDialog` 的**全部 5 个调用点**:
       *   `{open,onOpenChange,onSelect,defaultMediaType:"video"}` ×3、
       *   `{open,onOpenChange,onSelect}` ×2 —— **没有一个传 `max`**,
       * 多选分支在它那儿是不可达的死路。
       *
       * 服务端的批量能力(`{action:'import', assetIds}` ≤24)**保留** —— 它是
       */}
      <ImportMediaDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSelect={importAssets}
        defaultMediaType="video"
        videoFirst
      />

      <PanelMediaViewer
        items={items
          .filter(
            (item): item is PanelMediaItem & { url: string } =>
              typeof item.url === 'string' && item.status === 'completed'
          )
          .map((item) => ({
            id: item.resourceId,
            url: item.url,
            type: item.resourceType,
          }))}
        activeId={viewerId}
        onActiveIdChange={setViewerId}
      />
    </div>
  );
}
