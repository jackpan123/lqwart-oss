/**
 * 资产库面板 —— 工具条 / 网格 / 集合视图 / 批量条 / 三个弹层的**总装层**。
 *
 * 这个文件自己不画任何一个控件:它持有状态、把回调接到 hook 的写面上,然后
 * 决定此刻渲染哪一块。所有像素都在 `asset-*.tsx` 那十四个件里。
 *
 * ## 有界高度是硬契约(fe-B1)
 *
 * 根节点是 `flex min-h-0 flex-1 flex-col`,内部滚动区靠它才有界。**挂载方必须
 * 给出有界高度**,今天有两个挂载方、两条不同的来路:
 *
 * | 挂载方 | 有界高度从哪来 |
 * |---|---|
 * | `/suite/*`(panel) | `suite-shell.tsx:104` 的 `flex h-full min-h-0` |
 * | `/suite/media`(page) | 页面自己包的 `flex h-full min-h-0 flex-col` |
 *
 * 第二条是硬要求而不是风格问题:`(app)/layout.tsx:28` 那层是**普通 block
 * 容器**(`min-h-0 w-full flex-1 overflow-y-auto`),block 里没有 flex 主轴,
 * `flex-1` 直接不成立 ⇒ 本组件被内容撑到自然高 ⇒ 下面那个
 * `min-h-0 flex-1 overflow-y-auto` 的滚动区永远不溢出 ⇒ `onScroll` 永不触发
 * ⇒ 游标翻页彻底失效。**而第一屏看起来完全正常**:卡片都在、滚动也能滚(滚的是
 * 整页),只是网络面板里永远只有第一条 `/api/assets`、没有带 `cursor=` 的第二条。
 * 那条包装少写了不会有任何红,所以它写在这里而不是只写在页面里。
 *
 * ## 两个变体只差一张表(方案 §3.6)
 *
 * 内距、工具条排布、网格外边距、批量条怎么挂、缩放档位、档位存哪个 key ——
 * 全在下面的 `VARIANT` 表里,别处不许再分叉。`variant='page'` 另外**隐含没有
 * Templates 胶囊**。除此之外两边是同一
 * 棵树:工具条、网格、集合视图、批量条、三个弹层一个不差 —— 这正是实测结论
 * 「`/suite/media` 就是资产库的全宽版」的字面落地,它不该有第二套实现。
 *
 * ## 三层状态各归各位(方案 §3.2)
 *
 * | 层 | 住在哪 | 变了会怎样 |
 * |---|---|---|
 * | 筛选(11 维) | 本文件的 `useReducer` | 进查询串 ⇒ 重取 ⇒ 清空选择 |
 * | 服务端数据 + 乐观补丁 | `useAssetLibrary` | —— |
 * | 视图态(view/zoom/浮层/详情开在谁身上) | 本文件的 `useState` | **不碰数据** |
 *
 * 第三档单列是有代价的教训:切到 Labels 视图若也进筛选态,就会白发一次
 * `/api/assets`;而缩放滑块若进筛选态,拖一次滑块整个网格重取一遍。
 *
 * ## 插槽约定
 *
 * `showTemplates` / `leadingCells` / `children` 是 `workbench.tsx` 与
 * `edit-image-workbench.tsx` 在用的插槽。单数 `leadingCell` 已删:两个
 * 工作台都走数组形态(#116 闭环),单数路径成了没人验证的死分支——
 * edit 侧就是死在这条上(占位/结果格断链)。
 */
'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { toast } from 'sonner';

import { useRouter } from '@/core/i18n/navigation';
import { useAppContext } from '@/shared/contexts/app';
import {
  EMPTY_FILTER,
  type AssetLibraryFilter,
  type AssetLibraryItem,
} from '@/shared/contracts/asset-library';
import type { Taxon } from '@/shared/contracts/asset-mutations';
import {
  ASSET_UPLOAD_ACCEPTED_TYPES,
  ASSET_UPLOAD_MAX_FILES,
  AssetUploadResult,
} from '@/shared/contracts/asset-uploads';
import { itemEnvelope } from '@/shared/contracts/http-envelope';
import {
  useAssetCollections,
  type AssetCollectionKind,
} from '@/shared/hooks/use-asset-collections';
import { useAssetLibrary } from '@/shared/hooks/use-asset-library';
import { useAssetSelection } from '@/shared/hooks/use-asset-selection';
import { saveAssetToBrandKit } from '@/shared/lib/brand-kit-client';

import { AssetBulkBar } from './asset-bulk-bar';
import type { AssetCardMenuActions } from './asset-card';
import { AssetCollectionDialog } from './asset-collection-dialog';
import { AssetCollectionPickerPopover } from './asset-collection-picker';
import { AssetCollectionView } from './asset-collection-view';
import { AssetConfirmDialog } from './asset-confirm-dialog';
import { AssetDetailDialog } from './asset-detail-dialog';
import {
  ASSET_DOWNLOAD_MAX,
  assetDownloadFailureMessage,
  downloadAsset,
  downloadAssets,
} from './asset-download';
import { AssetNoResults } from './asset-empty-cta';
import { AssetEmptyState } from './asset-empty-state';
import { AssetGrid, AssetGridSkeleton } from './asset-grid';
import type { AssetPreviewLayout } from './asset-grid-layout';
import { AssetIpSafetyDialog } from './asset-ip-safety-dialog';
import {
  AssetLibraryToolbar,
  type AssetLibraryViewMode,
} from './asset-library-toolbar';
import {
  AssetScopeCoachmark,
  isCoachmarkViewport,
  markCurrentChatDiscovery,
  readCurrentChatDiscovery,
} from './asset-scope-coachmark';
import type { AssetScopeValue } from './asset-scope-menu';
import { AssetTemplatesView } from './asset-templates-view';
import { AssetUploadingCell, AssetUploadTile } from './asset-upload-cell';
import { appendUploadFiles } from './upload-duration';

/**
 * 两个变体的全部差异(方案 §3.6)。表之外不许再按 variant 分叉 —— 分叉散开以后,
 * 「全宽页忘了跟着改」会长得像一个纯视觉小瑕疵,而不是一处遗漏。
 *
 * 四个 class 字段全是**功能性**的,不是排版口味:
 *
 * - `pad`:全宽页那串里的 `relative` 是浮动批量条的定位基准(少了它条会以页面
 *   壳或更外层为基准跑位),`overflow-clip` 是它隐藏态 `translate-y-20` 的裁剪
 *   面(少了它未选中时条会从面板下沿探出半截)。两者都不是留白。
 *   两层叠起来才是它面板边缘的密度;少一层的后果不止是淡了一点 —— 内容起点
 *   整体左移/上移 1px,底下每一个控件的 x 都跟着差 1(线上量出来的)。
 *   **只有 `panel` 在这里声明 `@container/assets`**:全宽页的容器要挂在外面那层
 *   面板上(见根节点上方的表),挂这里会窄 18px、把五个断点的切换点一起平移。
 *   工具条根上写死的是 `justify-between`,而 `cn` 是 twMerge,只有同组才盖得掉。
 * - `gridClass`:全宽页是**空串**。此前这里挂着一串
 *   `-mt-2` 把 `pad` 里那 8px 的 `gap` 整个吃掉(工具条与网格贴死),
 *   `md:-mx-2` 又让网格左右各越出面板内沿 8px。两处都是线上量出来的。
 * - `bulk`:`floating` 时批量条常驻 DOM、靠三件套滑入滑出;`inline` 是文档流内
 *   的老样子(工作台右面板)。
 */
const PANEL_ZOOM_STEPS = [10, 8, 6, 4, 2] as const;
const VARIANT = {
  /** Compact mobile Creations uses the same query, paging and asset actions. */
  creations: {
    pad: '@container/assets',
    toolbarClass: '',
    gridClass: '',
    bulk: 'inline',
    zoomSteps: PANEL_ZOOM_STEPS,
    zoomKey: 'panel',
  },
  /** 工作台右面板。实测内距 13px(胶囊行左上角落在面板 +13,+13)。 */
  panel: {
    pad: '@container/assets p-[13px]',
    toolbarClass: '',
    gridClass: 'mt-3',
    bulk: 'inline',
    zoomSteps: PANEL_ZOOM_STEPS,
    zoomKey: 'panel',
  },
  /** `/suite/media` 全宽页。没有左侧工具面板,画幅宽一倍,所以档位整体更密。 */
  page: {
    pad: 'relative gap-[8px] overflow-clip bg-[#121314] px-0 md:rounded-[20px] md:border md:border-[rgba(214,225,255,0.02)] md:px-[8px]',
    toolbarClass:
      'flex shrink-0 flex-col justify-start gap-2 p-2 pt-4 @[440px]/assets:min-h-14 @[440px]/assets:flex-row @[440px]/assets:flex-nowrap @[440px]/assets:items-center @[440px]/assets:gap-x-3 @[440px]/assets:gap-y-2 @[440px]/assets:px-1 @[440px]/assets:py-2',
    gridClass: '',
    bulk: 'floating',
    zoomSteps: [12, 10, 8, 6, 4],
    zoomKey: 'page',
  },
} as const;

type AssetLibraryVariant = keyof typeof VARIANT;

/**
 * 两边都默认停在 index 3。
 *
 * 自适应)。旧「固定行高」语义是「网格密密麻麻」的根因:容器越宽塞得越多,
 * 806 时默认正是 4×200 的行);page 画幅宽一倍,同 index 下多两列。
 * 旧 localStorage 里存的下标 0–4 在新表下仍是合法下标,无需迁移。
 */
const DEFAULT_ZOOM_INDEX = 3;
/**
 * 档位持久化的 key 前缀。基础件 `AssetZoomSlider` 是纯受控的,存哪儿归装配层:
 * **两个变体各存各的** —— 画幅差一倍,共用一个档位会让其中一边永远是别人挑的。
 */
const ZOOM_STORAGE_PREFIX = 'lqwart.asset-library.zoom.';

/**
 * View Mode(Preview Layout 三档)的持久化 key。**不分变体**:它是「我想怎么看
 * 的既有范式落 localStorage。
 */
const PREVIEW_LAYOUT_STORAGE_KEY = 'lqwart.asset-library.preview-layout';

const PREVIEW_LAYOUTS: readonly AssetPreviewLayout[] = [
  'original-ratio',
  'crop-to-fill',
  'mixed-grid',
];

/** 翻下一页的触发距离:离底还有这么多像素时就预取,不等用户真的撞到底。 */
const LOAD_MORE_THRESHOLD_PX = 400;

const UploadResultEnvelope = itemEnvelope(AssetUploadResult);

/** 逐文件跳过原因 → 人话。按判别值出文案,不解析 message(集合失败同款纪律)。 */
const UPLOAD_SKIP_COPY: Record<
  AssetUploadResult['skipped'][number]['reason'],
  string
> = {
  invalid_type: 'unsupported type (png / jpg / webp / gif only)',
  too_large: 'over the 25MB limit',
  unreadable: 'not a readable image',
  store_failed: 'storage error — try again',
};

/** `Load the rest to select` 的两道闸(方案 §3.4)。 */
const LOAD_REST_LIMITS = { maxPages: 10, maxItems: 300 };

/**
 * 筛选态是**一个 reducer 而不是 11 个 useState**(方案 §3.2)。
 *
 * action 就是补丁本身:一次 dispatch 原子地改多维(点标签卡 = scope + labelId +
 * q 三维同时落)。拆成三个 setState 的话,React 虽然会批处理,但每一处调用点
 * 都得记得「这三个要一起改」—— 漏掉一个不会报错,只会让某一帧带着自相矛盾的
 * 筛选去发一次请求,而那次请求的结果看起来完全正常。
 */
function applyFilterPatch(
  filter: AssetLibraryFilter,
  patch: Partial<AssetLibraryFilter>
): AssetLibraryFilter {
  return { ...filter, ...patch };
}

/**
 * 右面板显式 `scope=unsorted`(方案 §2.2)。
 *
 * 契约的 wire 默认是 `all`,那是留给 `ImageHistoryDialog` 这类既有消费方的 ——
 * 它们要的是「我的全部产物」。面板顶部那个胶囊写着 Unsorted,就得真的是
 * unsorted,否则用户归档了一批之后会发现它们还在「未归档」里躺着。
 */
const PANEL_INITIAL_FILTER: AssetLibraryFilter = {
  ...EMPTY_FILTER,
  scope: 'unsorted',
};

/**
 * 收窄了视野的那几维。`limit` 不算(它是分页大小,不是筛选),`cursor` 不在
 * `AssetLibraryFilter` 里。
 *
 * `scope` / `sessionId` 也不算(2026-09-02 批⑥):范围胶囊换的是「看哪一格
 * `Empty, for now / Your first upload changes that.`,Current chat 下空给的是
 * `Nothing from this chat yet`,两者都是「空」而不是「筛空」;把 scope 算进
 * 筛选会让它们错落到 `No items to display + Clear filters` 上,而那颗钮点了
 * 只会把用户从他刚选的书架上踢回 Unsorted。`sessionId` 是 scope=chat 的
 * 伴随参数,同理。
 *
 * 从契约的 key 表派生而不是手抄一份:契约里加了新维度而这里忘了跟,后果是
 * 「按新维度筛到空」时错报成「库里什么都没有」—— 一处不会报错、只会说错话的
 * 遗漏。
 */
const NARROWING_KEYS = (
  Object.keys(PANEL_INITIAL_FILTER) as (keyof AssetLibraryFilter)[]
).filter((key) => key !== 'limit' && key !== 'scope' && key !== 'sessionId');

/**
 * 「这一屏空,是因为筛过,还是因为库里本来就没有」。
 *
 * 两者的下一步完全相反(去掉筛选 vs 去生成),所以空态画面也是两张 ——
 * 而不是那张 CTA 大图。判据只能是「与本变体的初始筛选有没有差异」,不能只看
 * `q`:按类型、按收藏、按标签筛到空,同样是筛出来的空。
 */
function isNarrowed(filter: AssetLibraryFilter): boolean {
  return NARROWING_KEYS.some(
    (key) => filter[key] !== PANEL_INITIAL_FILTER[key]
  );
}

/**
 * 空的 items 数组共用一个引用:「Current chat 但没有会话」时投影恒空,每帧
 * 新建 `[]` 会让下游按引用 memo 的选中项计算白跑。
 */
const NO_ITEMS: AssetLibraryItem[] = [];

function plural(count: number, noun = 'item'): string {
  return count === 1 ? `1 ${noun}` : `${count} ${noun}s`;
}

/** 对外 prop 表。导出是给聊天页壳(`ori-chat-shell`)按名引用,不是让别处扩展。 */
export interface AssetLibraryProps {
  /** 见头注的变体表。默认 `panel`,所以三个既有调用点一字不改。 */
  variant?: AssetLibraryVariant;
  showTemplates?: boolean;
  /**
   * 汇总页的 Templates 没有 hero,只有工具面才有)。
   */
  templatesHero?: { title: string; subtitle: string } | null;
  templatesFilters?: { resourceType: 'image' | 'video'; tools?: string[] };
  templatesIntroTool?: string;
  /**
   * Recreate 回调:把模板配方交给宿主。工作台直灌左面板;汇总页 stash
   * handoff 后跳 create-image。showTemplates 时挂载方必须一并传它
   * (给了 templatesView 的除外 —— 自定义视图自带回调)。
   */
  onApplyTemplate?: (
    preset: import('./template-presets').TemplatePreset
  ) => void;
  /**
   * Templates 胶囊选中时渲染的**自定义视图**(character 域的官方角色模板)。
   * 不给则渲染默认的 AssetTemplatesView(image 域的生成配方模板)——
   * 所以差异收在这个插槽而不是分叉出第二个资产库。
   */
  templatesView?: React.ReactNode;
  /**
   * 宿主要求右栏切到的视图(2026-08-21):视频模板 Recreate 跳模型页后要停在
   * Templates(spec §5.4)。只在值**变化**时生效一次;之后用户自己切胶囊不受
   */
  requestedView?: AssetLibraryViewMode;
  /**
   * 宿主要求右栏切到的范围(2026-09-02 批⑦):确认卡已提交态那颗 `View` 要把
   * 右栏切到 Current chat。与 `requestedView` 同一手法但带 `nonce`:同一颗钮
   * 可以连点两次(中间用户自己切去了别处),值相同则 effect 不会再跑,所以
   * 每次请求换一个 nonce。只在 nonce 变化时生效一次,之后用户自己切胶囊不受
   * 干预;不传 = 不干预。
   */
  requestedScope?: { value: AssetScopeValue; nonce: number };
  /**
   * 「没登录」态的整块内容(fe-M9;全宽页与聊天页右栏传 `AssetGoGenerateCta`)。
   *
   * `Empty, for now`(`AssetEmptyState`),与未登录那张五卡扇形不是同一张。
   * 插槽仍兼作开关 —— 传了它的挂载方(page 变体)库空时出 `Empty, for now`,
   * 没传的(工作台右面板)保持网格自己那句兜底,不动既有工作台的观感。
   */
  emptyState?: React.ReactNode;
  /** 注入到媒体网格首格的占位/上传格(生成中每 job 一格)。 */
  leadingCells?: React.ReactNode[];
  /**
   * 外部「资产已变化」信号:数值一变即静默重取列表(refreshing 遮罩,不闪
   * 骨架)。工作台生成完成时 bump 它,新产物立即出现在网格 —— 此前生成完
   * 什么都不发生,用户要手动刷新页面才能看到自己的图。
   */
  refreshToken?: number;
  /**
   * 当前聊天会话;`Current chat` 作用域按它取数。三态各有含义:
   * - `string`:聊天页、会话已建 —— `scope=chat&sessionId=…` 真取;
   * - `null`:聊天页、还没建会话(懒创建)—— 不发请求,空态说
   *   说 `No chat open` + `Start a new chat`。
   */
  chatSessionId?: string | null;
  /**
   * 首次引导气泡的宿主用户 id(localStorage 键要它);不传不出气泡。
   * 聊天页传,别的页不传 —— 气泡讲的是「这个聊天的产物」,在别的页出没意义。
   */
  coachmarkUserId?: string;
  /** `No chat open` 空态里的 `Start a new chat`。不传 = 跳 `/suite/chat`。 */
  onStartNewChat?: () => void;
  children?: React.ReactNode;
}

/**
 * 资产库 —— 工作台右面板(`variant='panel'`)与 `/suite/media` 全宽页
 * (`variant='page'`)是同一棵树。
 *
 * `showTemplates` 区分汇总页(4 个胶囊,含 Templates)与工具面(3 个)——
 * 实测差异,见 image-suite-spec.md §二/§三。
 */
export function AssetLibrary({
  variant = 'panel',
  showTemplates = false,
  templatesHero,
  templatesFilters,
  templatesIntroTool,
  onApplyTemplate,
  templatesView,
  requestedView,
  requestedScope,
  emptyState,
  leadingCells,
  refreshToken,
  chatSessionId,
  coachmarkUserId,
  onStartNewChat,
  children,
}: AssetLibraryProps) {
  const { pad, toolbarClass, gridClass, bulk, zoomSteps, zoomKey } =
    VARIANT[variant];
  const zoomStorageKey = `${ZOOM_STORAGE_PREFIX}${zoomKey}`;
  const [filter, patchFilter] = useReducer(
    applyFilterPatch,
    variant === 'creations'
      ? { ...PANEL_INITIAL_FILTER, scope: 'all' }
      : PANEL_INITIAL_FILTER
  );
  const [view, setView] = useState<AssetLibraryViewMode>('grid');
  useEffect(() => {
    if (!requestedView || variant === 'creations') return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 宿主事件(handoff 消费)驱动的一次性视图跳转,与「提交受理跳 grid」同一先例
    setView(requestedView);
  }, [requestedView, variant]);
  /**
   * 触屏多选态。桌面端一直是 hover 露出勾选框,这个开关只服务于**没有 hover 的
   * 那些设备** —— 工具条那颗 `md:hidden` 的 `Select` 是它唯一的入口。
   *
   * 否则用户点了 ✕、卡片上却还挂着一片勾选框,看着像没退出去。
   */
  const [selectionMode, setSelectionMode] = useState(false);
  const [zoomIndex, setZoomIndex] = useState(DEFAULT_ZOOM_INDEX);
  const [previewLayout, setPreviewLayout] =
    useState<AssetPreviewLayout>('mixed-grid');
  /** 详情弹层开在哪条资产上。`null` = 关着。 */
  const [detailId, setDetailId] = useState<string | null>(null);
  /**
   * 建集合弹窗。关闭时**只翻 open、不清 kind**:清掉的话退场动画那几帧里
   * 标题会闪回另一族的名字(`Create New Folder` 一闪变成 `Create New Label`)。
   */
  const [createDialog, setCreateDialog] = useState<{
    kind: AssetCollectionKind;
    open: boolean;
  }>({ kind: 'folder', open: false });
  /** 批量条的集合选择器。锚点存的是按钮本体 —— 浮层 fixed 定位要它的 rect。 */
  const [picker, setPicker] = useState<{
    kind: AssetCollectionKind;
    anchor: HTMLElement;
  } | null>(null);
  /**
   * 批量 IP 扫描弹层的待扫 id。非空 = 弹层开着 —— 打开那一刻的**快照**,
   * 不是每帧读 `selection.ids`:弹层开着时用户还能在背后改选择,拿实时的
   * 那份会让「报价 3 张、实扣 7 张」。
   */
  const [ipSafetyIds, setIpSafetyIds] = useState<readonly string[]>([]);

  /*
   * Current chat 作用域的三个派生量。`sessionId` **不进 reducer**、每帧从 prop
   * 派生:会话是懒创建的(第一次发送才有 id)、还会被切换/删除,存进筛选态
   * 就得再写一个 effect 去同步,而同步 effect 慢一帧的那一帧会带着旧会话 id
   * 发一次请求。派生没有这一帧。
   *
   * 没有会话时(`null` = 聊天页还没建,`undefined` = 非聊天页)**不能**把
   * `scope=chat` 发给 API —— 契约 refine 要求它与 sessionId 成对,少一个 400。
   * `useAssetLibrary` 没有 `enabled:false`(它零改动),所以退回 Unsorted 那份
   * 查询串喂它、投影强制为空:用户十有八九是从 Unsorted 切过来的,查询串
   * 一字不差 ⇒ hook 不重取、零请求;真取到的东西也不会露出来(投影恒空),
   * 空态由下面按 `chatSessionId` 三态分流。
   */
  const chatMode = filter.scope === 'chat';
  const chatSessionMissing = chatMode && !chatSessionId;
  const queryFilter: AssetLibraryFilter = !chatMode
    ? filter
    : chatSessionMissing
      ? { ...filter, scope: PANEL_INITIAL_FILTER.scope, sessionId: undefined }
      : { ...filter, sessionId: chatSessionId ?? undefined };

  const collections = useAssetCollections();
  const {
    items: fetchedItems,
    skeleton: fetchedSkeleton,
    refreshing,
    error,
    unauthenticated,
    hasMore,
    canLoadMore,
    filterKey,
    loadMore,
    loadUntil,
    refresh,
    mutations,
  } = useAssetLibrary(queryFilter);
  const items = chatSessionMissing ? NO_ITEMS : fetchedItems;
  // 没会话时连骨架都不出:那次(可能被复用的)请求不是这个作用域的。
  const skeleton = chatSessionMissing ? false : fetchedSkeleton;
  /*
   * filterKey(= 查询串)一变即清空选择:筛选换了以后,旧选中的 id 里可能有
   * 已经不可见的,批量条继续给它们计数就是在撒谎。
   *
   * 「chat 但无会话」时**不能**直接用 filterKey:上面为了零请求把查询串退成了
   * Unsorted 那份,与切过来之前一字不差 ⇒ hook 看不到 key 变化、Unsorted 里
   * 勾的那几张原样留着,而屏幕上此刻一张卡都没有 —— 批量条照旧报「5 selected」,
   * Delete / Download / IP safety 就会作用在用户看不见的资产上。给它拼一段
   * 只有这个状态才有的后缀,让选择随作用域一起清空;切回 Unsorted 时 key
   * 又回到原串,但 hook 已经把旧集合真的丢掉了(A→B→A 不复活),不会回魂。
   */
  const selection = useAssetSelection(
    chatSessionMissing ? `${filterKey}&scope=chat` : filterKey
  );

  /*
   * 档位从 localStorage 恢复。**必须在 effect 里读**:渲染期读的话服务端渲染
   * 出的是默认档、客户端首帧是存档档,两边 HTML 不一致 ⇒ hydration 报错。
   * 按 `suite-shell.tsx:56` 的先例走 inline disable,新文件不进
   * `eslint-suppressions.json`(方案 §3.2 fe-m12)。
   */
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(zoomStorageKey);
    } catch {
      // Safari 无痕下访问 localStorage 会直接抛。存不了就用默认档,不是错误。
      return;
    }
    if (stored === null) return;
    const parsed = Number(stored);
    // 越界/垃圾值一律忽略:档位是数组下标,喂进去会让行高变成 undefined。
    if (!Number.isInteger(parsed) || parsed < 0 || parsed >= zoomSteps.length) {
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage 只有客户端读得到,见上面的 hydration 说明
    setZoomIndex(parsed);
  }, [zoomStorageKey, zoomSteps.length]);

  const handleZoomChange = useCallback(
    (index: number) => {
      setZoomIndex(index);
      try {
        window.localStorage.setItem(zoomStorageKey, String(index));
      } catch {
        // 写不进去(无痕 / 配额满)只是下次进来回到默认档,不该打断这次拖动。
      }
    },
    [zoomStorageKey]
  );

  // View Mode 档从 localStorage 恢复 —— 与上面 zoom 的 effect 同一套纪律
  // (只能 effect 里读 / 吞异常 / 垃圾值忽略),理由见那段注释。
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(PREVIEW_LAYOUT_STORAGE_KEY);
    } catch {
      return;
    }
    if (!PREVIEW_LAYOUTS.includes(stored as AssetPreviewLayout)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage 只有客户端读得到,同 zoom 的 hydration 说明
    setPreviewLayout(stored as AssetPreviewLayout);
  }, []);

  const handlePreviewLayoutChange = useCallback((next: AssetPreviewLayout) => {
    setPreviewLayout(next);
    try {
      window.localStorage.setItem(PREVIEW_LAYOUT_STORAGE_KEY, next);
    } catch {
      // 同 zoom:写不进去只是下次回到默认档。
    }
  }, []);

  /*
   * 右面板必须有自己的滚动区。(app) 外壳整页 overflow-y-auto,真实数据把
   * 面板撑高后会变成整页滚动 —— 工具条和底部批量条会跟着滚走。占位数据下
   * 看不出来,是「从占位换成真数据」之后才冒出来的问题。
   */
  const handleScroll = useCallback(
    (event: React.UIEvent<HTMLDivElement>) => {
      const element = event.currentTarget;
      const remaining =
        element.scrollHeight - element.scrollTop - element.clientHeight;
      // `canLoadMore` 已经排掉了「正在飞」,所以这里不必再自己防重入。
      if (canLoadMore && remaining < LOAD_MORE_THRESHOLD_PX) void loadMore();
    },
    [canLoadMore, loadMore]
  );

  const openCreateDialog = useCallback((kind: AssetCollectionKind) => {
    setCreateDialog({ kind, open: true });
  }, []);

  const taxonOf = useCallback(
    (kind: AssetCollectionKind) =>
      kind === 'label' ? collections.labels : collections.folders,
    [collections.labels, collections.folders]
  );

  /** 下载一条。走同源转发端点 —— 跨域 `<a download>` 的文件名会被浏览器忽略。 */
  const downloadOne = useCallback(async (item: AssetLibraryItem) => {
    const result = await downloadAsset(item.id, item.title ?? undefined);
    if (!result.ok) toast.error(assetDownloadFailureMessage(result.reason));
  }, []);

  /**
   * 软隐藏(UI 文案是 Delete)。单卡 ⋮ 与批量条 🗑 共用这一条码 ——
   * 两处各写一遍的话,Undo 早晚只剩一处有。
   */
  const hideAssets = useCallback(
    async (assetIds: readonly string[]) => {
      const outcome = await mutations.setHidden(assetIds, true);

      if (outcome.applied.length > 0) {
        const applied = outcome.applied;
        // 已经从库里消失的 id 不该继续被批量条计数。
        selection.setMany(applied, false);
        toast.success(`${plural(applied.length)} deleted`, {
          // 撤销就是同一条端点的反向绝对目标态,不需要额外端点(方案 §3.9)。
          action: {
            label: 'Undo',
            onClick: () => void mutations.setHidden(applied, false),
          },
        });
      }
      if (outcome.skipped.length > 0) {
        toast.error(`${plural(outcome.skipped.length)} could not be deleted.`);
      }
    },
    [mutations, selection]
  );

  /**
   * 打标/去标 —— 单卡 ⋮ 与批量选择器共用这一条码(照 hideAssets 的先例:
   * 两处各写一遍的话,Undo 早晚只剩一处有)。
   *
   * Undo 是**精确反向**:前值在 `await` 之前同步捕获,只回滚这次真的改了状态
   * 的那些 id。混合选区里本就带标的资产在「打标 → Undo」之后必须保持带标 ——
   * 整批取反会把用户原有的标签一并摘掉,而端点收的是绝对目标态,反向调一次
   * 即撤销,不需要任何新端点。
   */
  const labelAssets = useCallback(
    async (
      targets: readonly AssetLibraryItem[],
      labelId: string,
      value: boolean
    ) => {
      const changed = new Set(
        targets
          .filter((item) => item.labelIds.includes(labelId) !== value)
          .map((item) => item.id)
      );
      const outcome = await mutations.setLabel(
        targets.map((item) => item.id),
        labelId,
        value
      );
      if (outcome.ok) {
        const revert = outcome.applied.filter((id) => changed.has(id));
        toast.success(
          `${plural(outcome.applied.length)} ${value ? 'labeled' : 'unlabeled'}`,
          revert.length > 0
            ? {
                action: {
                  label: 'Undo',
                  onClick: () =>
                    void mutations.setLabel(revert, labelId, !value),
                },
              }
            : undefined
        );
        return outcome;
      }
      toast.error(
        `${plural(outcome.applied.length)} updated, ${outcome.skipped.length} skipped.`
      );
      return outcome;
    },
    [mutations]
  );

  /**
   * 移动到文件夹(同上,单卡与批量共用)。Undo 按操作前的 folderId 分组逐组
   * 还原 —— 归档是单属,前值逐张不同(通常两组:Unsorted 的 null + 原文件夹),
   * 必须各回各家,而不是整批塞回同一个地方。
   */
  const moveAssets = useCallback(
    async (targets: readonly AssetLibraryItem[], folderId: string | null) => {
      const previousById = new Map(
        targets.map((item) => [item.id, item.folderId] as const)
      );
      const outcome = await mutations.setFolder(
        targets.map((item) => item.id),
        folderId
      );
      if (outcome.ok) {
        const revertGroups = new Map<string | null, string[]>();
        for (const id of outcome.applied) {
          const previous = previousById.get(id);
          if (previous === undefined || previous === folderId) continue;
          const group = revertGroups.get(previous) ?? [];
          group.push(id);
          revertGroups.set(previous, group);
        }
        toast.success(
          `${plural(outcome.applied.length)} moved`,
          revertGroups.size > 0
            ? {
                action: {
                  label: 'Undo',
                  onClick: () => {
                    for (const [previous, ids] of revertGroups) {
                      void mutations.setFolder(ids, previous);
                    }
                  },
                },
              }
            : undefined
        );
        return outcome;
      }
      toast.error(
        `${plural(outcome.applied.length)} updated, ${outcome.skipped.length} skipped.`
      );
      return outcome;
    },
    [mutations]
  );

  /** 卡片 ⋮ 菜单的那一整包。整包是可选 prop,所以这里给全,菜单才是活的。 */
  const menuActions = useMemo<AssetCardMenuActions>(
    () => ({
      labels: collections.labels,
      folders: collections.folders,
      onDownload: (item) => downloadOne(item),
      // 走共享 handler:单卡操作因此带上 toast + Undo(Unsorted 下移入文件夹
      // 的卡片当场从网格消失,与删除同型,toast 是唯一顺手的退路)。
      onToggleLabel: (item, labelId, next) =>
        labelAssets([item], labelId, next),
      onMoveToFolder: (item, folderId) => moveAssets([item], folderId),
      onDelete: (item) => hideAssets([item.id]),
      onSaveToBrandKit: (item) => saveAssetToBrandKit(item.id),
      onCreateCollection: openCreateDialog,
    }),
    [
      collections.labels,
      collections.folders,
      downloadOne,
      hideAssets,
      labelAssets,
      moveAssets,
      openCreateDialog,
    ]
  );

  /*
   * 胶囊四档(Unsorted / All Creations / Upload / Current chat),而「钻进某个
   * 文件夹」时真实 scope 是 `folder`(契约要求 scope=folder 与 folderId 成对,
   * 少一个直接 400)。文件夹里的东西按定义**一定不是** unsorted,所以投影到
   * All Creations —— 标成 Unsorted 是自相矛盾。代价是此刻胶囊说得比实际粗一档,
   * 登记为偏差。
   */
  const scopePill: AssetScopeValue =
    filter.scope === 'folder' ? 'all' : filter.scope;

  /*
   * 「Current chat」发现态(批⑥):两把 localStorage 键都以用户 id 入键。
   * 徽标用的 id 优先取宿主给的 `coachmarkUserId`,没给(非聊天页)退到会话
   * `null` = 还没读到(SSR / 首帧 / 没登录),那时不挂徽标也不出气泡:渲染期
   * 读 localStorage 会让服务端与客户端首帧不一致(与 zoom 档同一条 hydration 纪律)。
   */
  const { user } = useAppContext();
  const discoveryUserId = coachmarkUserId ?? user?.id;
  const [chatOpened, setChatOpened] = useState<boolean | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage 只有客户端读得到,同 zoom 档恢复的 hydration 说明
    setChatOpened(
      discoveryUserId
        ? readCurrentChatDiscovery(discoveryUserId, 'opened')
        : null
    );
  }, [discoveryUserId]);

  const markChatOpened = useCallback(() => {
    if (!discoveryUserId) return;
    markCurrentChatDiscovery(discoveryUserId, 'opened');
    setChatOpened(true);
  }, [discoveryUserId]);

  const handleScopeChange = useCallback(
    (next: AssetScopeValue) => {
      /*
       * 换范围时把「钻进了某个集合」整个撤掉,两维都清:
       * - `folderId` 是**必须**清的 —— 它与 scope 在契约里成对,留着直接 400;
       * - `labelId` 是**该**清的 —— 范围胶囊是这一层唯一的出口。标签筛选此刻在
       *   屏幕上没有任何可见痕迹(Filters 面板只管日期/工具/模型),不在这里清掉
       *   的话,用户点了 All Creations 却仍只看到一小撮,而且找不到是什么在筛。
       * `sessionId` 不在这里写:它每帧从 `chatSessionId` 派生(见 queryFilter)。
       */
      patchFilter({ scope: next, folderId: undefined, labelId: undefined });
      if (next === 'chat') markChatOpened();
    },
    [markChatOpened]
  );

  /*
   * 宿主要求切范围(确认卡的 `View` → Current chat,批⑦):与工具条
   * `selectScope` 同一套动作 —— 换范围 + 回到网格视图,用户在 Folders 里时
   * 也一样拽回来,因为他点的就是「去看这一单」。按 nonce 触发,见 prop 头注。
   */
  useEffect(() => {
    if (!requestedScope) return;
    handleScopeChange(requestedScope.value);
    setView('grid');
    // 只认 nonce:value 不变而 nonce 变了也是一次新请求;handleScopeChange 稳定。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedScope?.nonce]);

  /*
   * 首次引导气泡:只在聊天页(`coachmarkUserId` 给了)、从未出过、当前不在
   * Current chat、且视口够宽时出一次。锚点从 DOM 里按 testid 取而不是让工具条
   * 再暴露一个 ref:工具条那颗胶囊的锚点纪律是「点击时从事件取元素」,为一颗
   * 气泡给它加 ref prop 等于给三处互斥的胶囊副本再开一条 ref 通道。
   * 出现时机放在 effect 里 = 「页面装载后、胶囊已渲染」;状态存**元素**而不是
   * 布尔,气泡组件拿它量 rect。
   */
  const rootRef = useRef<HTMLDivElement>(null);
  const [coachmarkAnchor, setCoachmarkAnchor] = useState<HTMLElement | null>(
    null
  );
  useEffect(() => {
    if (!coachmarkUserId || chatMode) return;
    if (readCurrentChatDiscovery(coachmarkUserId, 'tooltip-shown')) return;
    if (!isCoachmarkViewport()) return;
    const anchor = rootRef.current?.querySelector<HTMLElement>(
      '[data-testid="asset-lib-scope-trigger"]'
    );
    if (!anchor) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 锚点只有挂载后才量得到,与 AssetAnchoredPopover 的「先渲染再量」同一先例
    setCoachmarkAnchor(anchor);
    // 依赖只收 userId:它是「这次会话要不要打招呼」的判据;chatMode 变了只
    // 意味着气泡该收(下面的 handler 已经收了),不该在切回来时再出一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coachmarkUserId]);

  const dismissCoachmark = useCallback(() => {
    setCoachmarkAnchor(null);
    if (coachmarkUserId) {
      markCurrentChatDiscovery(coachmarkUserId, 'tooltip-shown');
    }
  }, [coachmarkUserId]);

  const switchFromCoachmark = useCallback(() => {
    dismissCoachmark();
    handleScopeChange('chat');
    // 与工具条 `selectScope` 同款:切范围就是回到网格视图。
    setView('grid');
  }, [dismissCoachmark, handleScopeChange]);

  const showAllCreations = useCallback(() => {
    patchFilter({ ...PANEL_INITIAL_FILTER, scope: 'all' });
  }, []);

  const router = useRouter();
  /** `Start a new chat`:聊天页壳给了回调就用它,别的页跳去聊天页。 */
  const startNewChat = useCallback(() => {
    if (onStartNewChat) onStartNewChat();
    else if (variant === 'creations') router.replace('/suite/chat');
    else router.push('/suite/chat');
  }, [onStartNewChat, router, variant]);

  /**
   * 上传:隐藏 input 收文件 → POST multipart → 成功后整列表 refresh。
   * 在飞期间每个文件一格占位(经 leadingCells 进网格,吃虚拟化的常驻规则)。
   */
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [uploadingNames, setUploadingNames] = useState<readonly string[]>([]);

  const handleUploadFiles = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0) return;
      const batch = files.slice(0, ASSET_UPLOAD_MAX_FILES);
      if (files.length > batch.length) {
        // 到顶不是错误,但必须说出来(Load the rest 同款诚实)。
        toast.message(
          `Uploads are capped at ${ASSET_UPLOAD_MAX_FILES} at a time — sending the first ${ASSET_UPLOAD_MAX_FILES}.`
        );
      }
      setUploadingNames(batch.map((file) => file.name?.trim() || 'untitled'));
      try {
        const form = new FormData();
        /* 视频/音频的时长在浏览器探一次随表单带上(图片没有,不带)。 */
        await appendUploadFiles(form, batch);
        const response = await fetch('/api/assets/upload', {
          method: 'POST',
          body: form,
        });
        const parsed = UploadResultEnvelope.safeParse(await response.json());
        if (!response.ok || !parsed.success) {
          toast.error('Upload failed — nothing was added.');
          return;
        }
        const { items: uploaded, skipped } = parsed.data.data;
        if (uploaded.length > 0) {
          toast.success(`${plural(uploaded.length)} uploaded`);
          // 服务端已按可见性投影出完整列表项,但插入位置归排序;整刷最简单
          // 且上传频率撑不满一次列表 GET 的成本。
          await refresh();
        }
        if (skipped.length > 0) {
          toast.error(
            `${skipped.length} skipped — ${UPLOAD_SKIP_COPY[skipped[0].reason]}`
          );
        }
      } catch {
        toast.error('Upload failed — nothing was added.');
      } finally {
        setUploadingNames([]);
      }
    },
    [refresh]
  );

  const uploadCells = useMemo<React.ReactNode[]>(
    () =>
      view === 'grid' && filter.scope === 'upload'
        ? [
            <AssetUploadTile
              key="upload-tile"
              onPick={() => uploadInputRef.current?.click()}
            />,
            ...uploadingNames.map((name, index) => (
              <AssetUploadingCell key={`uploading-${index}`} name={name} />
            )),
          ]
        : [],
    [filter.scope, uploadingNames, view]
  );
  const gridLeadingCells = useMemo(
    () => [...uploadCells, ...(leadingCells ?? [])],
    [leadingCells, uploadCells]
  );
  const handleToggleFavorite = useCallback(
    (id: string, next: boolean) => {
      void mutations.setFavorite([id], next);
    },
    [mutations]
  );

  const collectionKind: AssetCollectionKind =
    view === 'folders' ? 'folder' : 'label';

  /*
   * 进管理视图时重取一次列表:三条 GET 只在挂载时发,session 内打标/归档/
   * 删除后卡片上的计数会陈旧,进视图刷新即根治(旧数据在飞时走既有的
   * opacity 蒙层,不闪骨架)。依赖收稳定的 refresh 函数而**不是** taxonOf ——
   * 后者的身份跟着列表数据走,refresh 落地一次就换一次,effect 会自转不停。
   */
  const labelsRefresh = collections.labels.refresh;
  const foldersRefresh = collections.folders.refresh;
  useEffect(() => {
    if (view === 'labels') void labelsRefresh();
    if (view === 'folders') void foldersRefresh();
  }, [view, labelsRefresh, foldersRefresh]);

  /*
   * Generate,右面板自动跳回 Unsorted 网格并在首格画出占位卡)。
   *
   * 这不只是观感 —— 占位卡(`LiveGenerationCell`)是 job 终态的**唯一订阅
   * 方**,而它只在 grid 视图渲染。用户停在 Labels/Folders/Templates 点生成,
   * 占位卡根本不挂载:整个过程零反馈,完成了网格也不刷新,那一单在界面上
   *
   * 触发条件取「占位格**增多**」而不是「非空」:生成中用户主动切去 Folders
   * 翻文件夹是正当操作,不该被后续每次重渲染拽回来;失败卡赖在格里(长度
   * 不变)同理不该拽。
   */
  const leadingCellCount = leadingCells?.length ?? 0;
  const prevLeadingCellCountRef = useRef(leadingCellCount);
  useEffect(() => {
    const grew = leadingCellCount > prevLeadingCellCountRef.current;
    prevLeadingCellCountRef.current = leadingCellCount;
    if (!grew) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 提交受理是外部事件,视图得跟着跳;按 zoom 档恢复(本文件 ~294 行)的先例走 inline disable
    setView('grid');
  }, [leadingCellCount]);

  const handleOpenCollection = useCallback(
    (taxon: Taxon) => {
      if (collectionKind === 'label') {
        /*
         * 标签与文件夹正交:一张图可以既在某个文件夹里、又带这个标签。若保持
         * scope=unsorted,点进标签只会看到「没归档过的那部分」—— 少掉的那些
         * 不报错、只是静默不见,正是本轮最想消灭的那类假阴性。
         */
        patchFilter({
          scope: 'all',
          folderId: undefined,
          labelId: taxon.id,
          q: undefined,
        });
      } else {
        patchFilter({
          scope: 'folder',
          folderId: taxon.id,
          labelId: undefined,
          q: undefined,
        });
      }
      setView('grid');
    },
    [collectionKind]
  );

  const handleCollectionDeleted = useCallback(
    (taxon: Taxon) => {
      /*
       * 删掉的正好是当前筛选的那一个 ⇒ 先把筛选摘掉。否则用户停在一个永远空的
       * 网格上,而那个「空」不是「没东西」,是筛选指向了一个不存在的 id。
       * 筛选一变 hook 自己会从头重取,所以这条路径**不再** refresh 一次。
       */
      if (filter.labelId === taxon.id) {
        patchFilter({ labelId: undefined });
        return;
      }
      if (filter.folderId === taxon.id) {
        patchFilter({ scope: 'all', folderId: undefined });
        return;
      }
      // 没删到当前筛选头上,但资产侧的 labelIds / folderId 已经脏了(服务端
      // cascade 删掉了那批归属关系),得重取才不会拿旧归属去画勾选态。
      void refresh();
    },
    [filter.folderId, filter.labelId, refresh]
  );

  /*
   * 外部资产变化信号(refreshToken):跳过首挂 —— useAssetLibrary 首挂自己
   * 会取,这里再取一次只是浪费一趟往返。
   */
  const lastRefreshTokenRef = useRef(refreshToken);
  /** 网格滚动区 —— 翻页监听与虚拟化窗口共用同一个滚动源。 */
  const gridScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (refreshToken === lastRefreshTokenRef.current) return;
    lastRefreshTokenRef.current = refreshToken;
    void refresh();
  }, [refreshToken, refresh]);

  const selectedItems = useMemo(
    () => items.filter((item) => selection.selected.has(item.id)),
    [items, selection.selected]
  );

  /**
   * 批量选择器的勾选态:**全都有**才算勾上,只有一部分算半勾。
   *
   * 一律显示未勾的话,用户看不出「这批里已经有 3 个在这个文件夹了」,于是把
   * 「移动 15 个」当成「移动 18 个」—— 数字上的差异事后无从察觉。
   */
  const pickerMarks = useMemo(() => {
    if (picker === null) return null;
    const total = selectedItems.length;
    const tally = new Map<string, number>();
    for (const item of selectedItems) {
      const owned =
        picker.kind === 'label'
          ? item.labelIds
          : item.folderId === null
            ? []
            : [item.folderId];
      for (const id of owned) tally.set(id, (tally.get(id) ?? 0) + 1);
    }
    const checked = new Set<string>();
    const mixed = new Set<string>();
    for (const [id, count] of tally) {
      if (count === total) checked.add(id);
      else mixed.add(id);
    }
    return { checked, mixed };
  }, [picker, selectedItems]);

  const handlePickerToggle = useCallback(
    async (taxon: Taxon, next: boolean) => {
      if (picker === null) return;
      // toast(含 Undo)与失败文案都在共享 handler 里;入参换成 selectedItems
      // 是 Undo 的需要 —— 前值(labelIds / folderId)只有列表项身上有。
      if (picker.kind === 'label') {
        await labelAssets(selectedItems, taxon.id, next);
      } else {
        // 点已勾选的那个文件夹 = 移出到 Unsorted(归档是单属,给的是目标)。
        await moveAssets(selectedItems, next ? taxon.id : null);
      }
    },
    [picker, selectedItems, labelAssets, moveAssets]
  );

  const handleBulkDownload = useCallback(async () => {
    const total = selection.ids.length;
    const { completed, failed, skipped, stoppedBy } = await downloadAssets(
      selection.ids
    );
    if (completed.length === total) {
      toast.success(`${plural(completed.length)} downloaded`);
      return;
    }
    /*
     * 一次说清三段:成了几个、没成几个、为什么。`stoppedBy` 优先 —— 它是整批
     * 提前中止的原因(401),比第一条失败的原因更能解释「后面那些为什么没发」。
     */
    const reason = stoppedBy
      ? assetDownloadFailureMessage(stoppedBy)
      : failed.length > 0
        ? assetDownloadFailureMessage(failed[0].reason)
        : `Downloads are capped at ${ASSET_DOWNLOAD_MAX} at a time.`;
    toast.error(
      `${completed.length} downloaded, ${failed.length + skipped.length} not — ${reason}`
    );
  }, [selection.ids]);

  const handleBulkFavorite = useCallback(async () => {
    // 绝对目标态:批量条那颗 ☆ 是「加入收藏」,不是逐个取反(取反会把这批里
    // 已经收藏的那些反而取消掉)。Undo 同理只反向「这次新收藏的」—— 用户原有
    // 的收藏不许被顺手摘掉;前值在 await 之前同步捕获(乐观补丁马上会盖掉它)。
    const newlyFavorited = new Set(
      selectedItems.filter((item) => !item.favorite).map((item) => item.id)
    );
    const outcome = await mutations.setFavorite(selection.ids, true);
    if (outcome.ok) {
      const revert = outcome.applied.filter((id) => newlyFavorited.has(id));
      toast.success(
        `${plural(outcome.applied.length)} added to favorites`,
        revert.length > 0
          ? {
              action: {
                label: 'Undo',
                onClick: () => void mutations.setFavorite(revert, false),
              },
            }
          : undefined
      );
      return;
    }
    toast.error(
      `${plural(outcome.applied.length)} added, ${outcome.skipped.length} skipped.`
    );
  }, [mutations, selection.ids, selectedItems]);

  const handleLoadRest = useCallback(async () => {
    const added = await loadUntil(LOAD_REST_LIMITS);
    selection.setMany(added, true);
    // 到顶不是错误,但必须说出来 —— 「只选到了前 300 条」诚实优于假装全选。
    if (added.length >= LOAD_REST_LIMITS.maxItems) {
      toast.message(
        `Selected the first ${LOAD_REST_LIMITS.maxItems} — narrow the filters to select more.`
      );
    }
  }, [loadUntil, selection]);

  const allLoadedSelected =
    items.length > 0 && items.every((item) => selection.selected.has(item.id));

  return (

    <div
      ref={rootRef}
      data-testid="asset-library"
      className={`flex min-h-0 min-w-0 flex-1 flex-col ${pad}`}
    >
      {/* 上传瓦片的隐藏文件选择器。files 必须**同步**取走:清 value 会把
          live FileList 一并清空,异步再读就是空数组。 */}
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        accept={ASSET_UPLOAD_ACCEPTED_TYPES.join(',')}
        className="hidden"
        data-testid="asset-upload-input"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          // 清 value:同一文件再选一次(软删后重传复活)也要触发 onChange。
          event.currentTarget.value = '';
          void handleUploadFiles(files);
        }}
      />
      {variant === 'creations' ? (
        <Tabs.Root
          value={filter.scope}
          onValueChange={(value) => handleScopeChange(value as 'all' | 'chat')}
          className="contents"
        >
          <Tabs.List
            className="mb-0 ml-3 flex h-[34px] shrink-0 items-center gap-[2px] self-start rounded-[100px] border border-[rgba(214,225,255,0.02)] bg-[rgba(211,237,248,0.11)] outline-none"
            aria-label="Creation scope"
          >
            {(
              [
                { value: 'all', label: 'All creations' },
                { value: 'chat', label: 'Current chat' },
              ] as const
            ).map(({ value, label }) => (
              <Tabs.Trigger
                key={value}
                value={value}
                className={`flex cursor-pointer items-center justify-center rounded-[100px] px-[10px] py-2 [outline-color:-webkit-focus-ring-color] transition-colors ${filter.scope === value ? 'bg-white font-semibold text-[#111113]' : 'bg-transparent font-medium text-[#b0b4ba] hover:opacity-80'}`}
              >
                <p className="text-[12px] leading-4 whitespace-nowrap">
                  {label}
                </p>
              </Tabs.Trigger>
            ))}
          </Tabs.List>
        </Tabs.Root>
      ) : (
        <AssetLibraryToolbar
          // 不传:两个 prop 各说各话时,`variant='page' showTemplates` 会画出一个
          showTemplates={variant === 'panel' && showTemplates}
          view={view}
          onViewChange={setView}
          scope={scopePill}
          onScopeChange={handleScopeChange}
          onCreateFolder={() => openCreateDialog('folder')}
          // `null`(还没读到 / 没登录)不挂徽标:只有确认「没点开过」才挂。
          chatScopeNew={chatOpened === false}
          filter={filter}
          onFilterChange={patchFilter}
          facets={collections.facets}
          zoomIndex={zoomIndex}
          zoomSteps={zoomSteps}
          onZoomChange={handleZoomChange}
          previewLayout={previewLayout}
          onPreviewLayoutChange={handlePreviewLayoutChange}
          onSelectMode={() => setSelectionMode(true)}
          className={toolbarClass}
        />
      )}

      {children}

      {view === 'grid' ? (
        <div
          ref={gridScrollRef}
          className={`${gridClass} min-h-0 flex-1 overflow-y-auto`}
          onScroll={handleScroll}
        >
          {/*
            五种状态互斥,一次只显示一个 —— 同时挂空态和错误会给出两条互相
            矛盾的信息("这里还没东西" + "读取失败"),用户不知道该信哪条。

            出骨架的判据是 `skeleton`(= 在飞且一条都还没有)而**不是**
            `loading`:筛选变化时 loading 也是 true,而那时旧网格还在,盖一层
            骨架等于把用户已经看到的东西闪掉一次。那种情况走下面的 refreshing。

            末档「空」在装配层判而不是丢给 `AssetGrid` 自己那句兜底文案:全宽页
            的空态是一整块带 CTA 的画面,而网格只知道自己有几张卡、不知道此刻是
            面板还是整页。判据里带上 `leadingCells` 是因为「一条历史都没有、但正在
            出第一张图」不是空 —— 那时要让网格把首格画出来。
          */}
          {skeleton ? (
            <AssetGridSkeleton />
          ) : unauthenticated ? (
            (emptyState ?? (
              <p className="py-12 text-center text-[13px] text-[#5c6166]">
                Sign in to see what you&apos;ve made.
              </p>
            ))
          ) : chatMode && chatSessionId === undefined ? (
            /*
              Current chat 但这不是聊天页(批⑥ §0.3 实例 4):没有会话可查,
              什么请求都没发,所以排在错误/筛空之前 —— 那两个判据说的都是
              别的作用域那次请求的事,与这一屏无关。
            */
            <AssetEmptyState
              kind="no-chat-open"
              compact={variant === 'creations'}
              onShowAll={showAllCreations}
              onStartNewChat={startNewChat}
            />
          ) : error &&
            // 没会话时那个 error 属于被复用的 Unsorted 请求,不是这一屏的事。
            !chatSessionMissing &&
            items.length === 0 &&
            !leadingCells?.length &&
            uploadCells.length === 0 ? (
            // 全宽错误块只在「确实没有任何东西可画」时出现;有数据/占位格时
            // 错误走下面网格上方的细条 —— 一次瞬断不该把用户已看到的网格、
            // 正在飞的生成占位整页闪没(冷启瞬断修复,2026-08-12)。
            // 全仓资产库只留这一个 role="alert"(方案 §3.7,role 挂在
            // AssetEmptyState 的 load-failed 上);这两个错误分支互斥,同一时刻
            // `Couldn’t load creations / Try again`。
            <AssetEmptyState
              kind="load-failed"
              onRetry={() => void refresh()}
            />
          ) : isNarrowed(filter) &&
            items.length === 0 &&
            !leadingCells?.length &&
            uploadCells.length === 0 ? (
            /*
              筛出来的空排在 `emptyState` **前面**:两个条件会同时成立(库里
              有东西、但当前筛选一条都不匹配),先命中的那个才是对的那句话。
              顺序反过来的表现是搜一个不存在的词却被劝去生成新内容。
              这一支两个变体都吃 —— 右面板筛到空时同样不该说「这里还没东西」。
              `Clear filters` **留在** Current chat:用户要的是这个会话的东西,
              把他踢回 Unsorted 等于把刚选的书架抽走。
            */
            chatMode ? (
              <AssetEmptyState
                kind="no-matches-in-chat"
                onClearFilters={() =>
                  patchFilter({ ...PANEL_INITIAL_FILTER, scope: 'chat' })
                }
              />
            ) : (
              <AssetNoResults
                onClear={() => patchFilter(PANEL_INITIAL_FILTER)}
              />
            )
          ) : chatMode &&
            items.length === 0 &&
            !leadingCells?.length &&
            uploadCells.length === 0 ? (
            /*
              聊天页的 Current chat 空(实例 2)—— 会话已建但还没产物,或者
              也是这句,因为聊天面板本身处于激活态)。两个变体都吃:菜单项
              恒显示,工作台右面板也进得来这一支。
            */
            <AssetEmptyState
              kind="nothing-from-chat"
              onShowAll={showAllCreations}
            />
          ) : variant === 'creations' &&
            items.length === 0 &&
            !leadingCells?.length &&
            uploadCells.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[14px] leading-5 text-[#696e77]">
              No creations yet
            </div>
          ) : emptyState &&
            items.length === 0 &&
            !leadingCells?.length &&
            uploadCells.length === 0 ? (
            /*
              库里一条都没有(实例 1)。只在传了 `emptyState` 的挂载方(page
              自己的兜底句 —— 见 props 注释。Upload 作用域那句话不同。
            */
            <AssetEmptyState
              kind="library-empty"
              uploadScope={filter.scope === 'upload'}
            />
          ) : (
            <div
              aria-busy={refreshing || undefined}
              className={`transition-opacity ${variant === 'creations' ? 'p-2' : ''} ${refreshing ? 'opacity-60' : ''}`}
            >
              {error ? (
                <div
                  role="alert"
                  className="mb-2 flex items-center justify-between gap-2 rounded-[8px] bg-[rgba(255,107,129,0.1)] px-3 py-2 text-[12px] text-[#ff6b81]"
                >
                  <span>{error}</span>
                  <button
                    type="button"
                    onClick={() => void refresh()}
                    className="shrink-0 cursor-pointer rounded-[6px] bg-white/10 px-2.5 py-1 font-medium text-[#edeef0] transition-colors hover:bg-white/15"
                  >
                    Retry
                  </button>
                </div>
              ) : null}
              <AssetGrid
                items={items}
                leadingCells={gridLeadingCells}
                selected={selection.selected}
                selectionMode={selectionMode}
                // 档位表按 variant 走(VARIANT.zoomSteps,值 = 目标列数),
                // 不是模块级常量 —— 全宽页与右面板画幅差一倍,共用一套档位
                // 会让其中一边永远停在别人挑的大小上。
                columns={zoomSteps[zoomIndex]}
                previewLayout={previewLayout}
                menuActions={menuActions}
                scrollRef={gridScrollRef}
                onToggleSelect={selection.toggle}
                onToggleSelectMany={selection.setMany}
                onSelectRange={selection.selectRange}
                onToggleFavorite={handleToggleFavorite}
                onOpenDetail={setDetailId}
              />
            </div>
          )}
        </div>
      ) : view === 'templates' ? (
        // 自定义 Templates 视图优先(character 域的官方角色模板,见 props 注释)。
        (templatesView ?? (
          <AssetTemplatesView
            hero={
              templatesHero === undefined
                ? {
                    title: 'Create Image',
                    subtitle:
                      'Describe an image and generate it',
                  }
                : templatesHero
            }
            filters={templatesFilters ?? { resourceType: 'image' }}
            introTool={templatesIntroTool}
            // showTemplates 时挂载方必须传回调(见 props 注释);兜底 no-op
            // 只护住类型,不承诺行为。
            onApply={onApplyTemplate ?? (() => undefined)}
          />
        ))
      ) : (
        <AssetCollectionView
          collection={taxonOf(collectionKind)}
          counts={taxonOf(collectionKind).counts}
          onOpenCollection={handleOpenCollection}
          onDeleted={handleCollectionDeleted}
          // 注入真组件。集合的删除不可撤销(那批归属关系没了),所以恒 destructive。
          renderConfirm={(props) => (
            <AssetConfirmDialog {...props} destructive />
          )}
        />
      )}

      {/*
        批量条只跟着网格走:集合视图下屏幕上根本没有卡片,浮一条「18 项已选中」
        用户无从核对自己选了什么。选择本身不清空(filterKey 没变),切回来原样在。

        这里**只按视图门控、不按 count 门控**:floating 形态下条是常驻 DOM 的
        (靠 translate/opacity 滑入滑出),外面再补一次 `selection.size > 0 &&`
        等于把节点又卸掉,滑出滑入两个动画一起没。inline 形态由条自己早退。
      */}
      {view === 'grid' && (
        <AssetBulkBar
          floating={bulk === 'floating'}
          count={selection.size}
          loadedCount={items.length}
          hasMore={hasMore}
          allLoadedSelected={allLoadedSelected}
          openPicker={picker?.kind ?? null}
          confirmDialog={AssetConfirmDialog}
          // `selectionMode` 一并归位。只清 selection 的话,卡片上那片勾选框会
          // 继续挂着,用户点了 ✕ 却看不出自己已经退出去了。
          onClear={() => {
            selection.clear();
            setSelectionMode(false);
          }}
          onDownload={handleBulkDownload}
          onPickCollection={(kind, anchor) => setPicker({ kind, anchor })}
          onFavorite={handleBulkFavorite}
          onCheckIpSafety={() => setIpSafetyIds(selection.ids)}
          onDelete={() => hideAssets(selection.ids)}
          onLoadRest={handleLoadRest}
        />
      )}

      {/*
        批量 IP 扫描。id 在打开那一刻**快照**下来(而不是每帧读 selection.ids):
        弹层开着时用户还能在背后改选择,拿实时的那份会让报价与实扣对不上 ——
        看到的是 3 张的价,扫的是 7 张。
      */}
      <AssetIpSafetyDialog
        assetIds={ipSafetyIds}
        open={ipSafetyIds.length > 0}
        onOpenChange={(next) => {
          if (!next) setIpSafetyIds([]);
        }}
      />

      {picker && pickerMarks && (
        <AssetCollectionPickerPopover
          anchor={picker.anchor}
          onClose={() => setPicker(null)}
          collection={taxonOf(picker.kind)}
          checkedIds={pickerMarks.checked}
          mixedIds={pickerMarks.mixed}
          onToggle={handlePickerToggle}
          onCreateNew={() => {
            /*
             * 先收浮层再开弹窗。弹窗 portal 到 body,而浮层是「点外部即关」的:
             * 两个同时开着时,用户在弹窗里的第一次点击会被浮层判成外部点击。
             * 顺序反了不会报错,只是那次点击顺手把浮层收掉 —— 而浮层收掉的
             * 一瞬间焦点回到一个已经卸载的锚点上,弹窗的焦点陷阱就废了。
             */
            const kind = picker.kind;
            setPicker(null);
            openCreateDialog(kind);
          }}
        />
      )}

      <AssetDetailDialog
        assetId={detailId}
        items={items}
        onNavigate={setDetailId}
        onClose={() => setDetailId(null)}
        hasMore={hasMore}
        loadMore={loadMore}
        onToggleFavorite={(assetId, value) =>
          void mutations.setFavorite([assetId], value)
        }
        onDelete={(assetId) => {
          // 先关再删:删掉之后这条资产就从投影里没了,弹层会停在一个不存在的
          // id 上(那时它只能显示「已经不在了」——技术上没错,但用户刚按的是
          // 删除,不需要再被告知一次)。
          setDetailId(null);
          void hideAssets([assetId]);
        }}
        onDownload={(item) => void downloadOne(item)}
        menuActions={menuActions}
      />

      <AssetCollectionDialog
        kind={createDialog.kind}
        mode="create"
        open={createDialog.open}
        onOpenChange={(open) =>
          setCreateDialog((current) => ({ ...current, open }))
        }
        onSubmit={(name) => taxonOf(createDialog.kind).create(name)}
      />

      {/* 首次引导气泡(portal 到 body,自己不占这棵树的布局)。 */}
      {coachmarkAnchor && (
        <AssetScopeCoachmark
          anchor={coachmarkAnchor}
          onSwitch={switchFromCoachmark}
          onDismiss={dismissCoachmark}
        />
      )}
    </div>
  );
}
