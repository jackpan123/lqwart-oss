/**
 * useAssetCollections —— 标签 / 文件夹的列表与 CRUD,外加 Filters 的真实档位。
 *
 * 三份数据(labels / folders / facets)住在一个 hook 里,是因为它们的消费方是
 * 同一个:`AssetLibraryContext` 要同时拿着 `labelsById` / `foldersById` 渲染
 * 卡片菜单的勾选态,和 `facets` 渲染 Filters 的两个下拉。拆成三个 hook 的话
 * 调用方得挂三次、再自己拼一个 context value,而每多挂一次就多一份重复的
 * GET —— 这三条 GET 都是每用户全量小表,重复取没有任何收益。
 *
 * 资产本身的读写不在这里(那是 `use-asset-library.ts`)。两者的耦合点只有一条:
 * **删掉一个标签/文件夹之后,资产列表是脏的**(那批资产少了一个标签,或从
 * 文件夹里回落到 Unsorted),调用方要顺手 `library.refresh()`。这个 hook 不
 * 持有资产状态,替它刷新只能靠回调穿透,那会把两条互不相干的取数链焊死。
 *
 * ## 一、两族只写一份码,但错误文案带各自的名词
 *
 * 同样是一份泛化实现 + 一个 `kind` 参数)。这里照做:`useTaxonCollection(kind)`
 * 被调用两次,kind 只决定两件事 —— 路径前缀,和文案里的那个名词。
 *
 * 复制粘贴两份的失败形态是具体的:标签那份修了「404 时把本地那行摘掉」,
 * 文件夹那份忘了跟,于是用户在文件夹视图里对着一个已经不存在的条目反复改名。
 * 而合并之后又必须让调用方分得出族,否则弹窗上会出现「已有同名标签」——
 * 用户明明在建文件夹。所以 kind 一路传到 `FAILURE_MESSAGE` 的那个 `noun`。
 *
 * ## 二、失败必须能被 UI 分辨,不许糊成一句「操作失败」
 *
 * 写面的四种失败在 wire 上有两处**同码**:重名与超 200 个都是 409
 * `conflict`(`bff-envelope.ts` 的 `ERROR_HTTP_STATUS` 定死),名字超长与空名
 * 都是 400 `validation`。只看状态码的话,用户会在「换个名字就好」和「先删掉
 * 几个」之间完全无从判断 —— 前者点一下就过去了,后者得先去清理列表。
 *
 * 于是拆开的办法各不相同,都写在 `classifyWriteFailure()` 上:
 * - 400 **在本地就判掉**,压根不发请求(前后端同一个 `TaxonName` zod);
 * - 409 靠服务端 `error.details.reason` 子码分流,子码缺失才用本地条目数兜底。
 *
 * 剩下 `rate_limited`(429,建行那条路径有 1s 最小间隔,双击就会撞)与
 * `not_found`(404,别人的 id 与不存在同形)也各有各的文案 —— `failed` 只留给
 * 真正未知的那一类(网络断、500、信封漂形)。
 *
 * `GET /api/assets/facets` 的档位是服务端对**真实数据**取 DISTINCT 现算的
 * (api-B1),而且已经与 `visibleAssetWhere` 求过交:能出现在这份列表里的档位,
 * 选中之后必然筛得出资产。所以这里不去重、不排序、不丢 `count === 0`、也不
 * 因为 `label` 看起来像原始 slug 就跳过 —— 藏掉一个档位,用户就再也筛不到
 * 那批资产了,而显示一个原始 slug 只是不好看。两种代价不在一个量级。
 */
'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { z } from 'zod';

import type { AssetFacetOption } from '@/shared/blocks/image-suite/asset-facet-labels';
import {
  ASSET_TAXON_MAX_PER_USER,
  ASSET_TAXON_NAME_MAX,
  Taxon,
  TaxonDeleted,
  TaxonWithCount,
} from '@/shared/contracts/asset-mutations';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';

/** 与 `use-asset-library.ts` 同一个值:后端一挂,骨架不能停在那儿转一辈子。 */
const REQUEST_TIMEOUT_MS = 15_000;

const TaxonListEnvelope = itemEnvelope(z.array(TaxonWithCount));
const TaxonEnvelope = itemEnvelope(Taxon);
const TaxonDeletedEnvelope = itemEnvelope(TaxonDeleted);

/**
 * 档位的 wire 形状。**这里是它唯一的 zod 副本**,而不是第二份定义:
 * `asset-facet-labels.ts` 里的 `AssetFacetOption` 是刻意零 import 的(它同时被
 * route 与客户端组件吃,不引任何依赖就不会有人把 drizzle 拽进客户端包),因此
 * 它没法自己带 schema。两边的对齐由下面 `parseFacets()` 的返回类型在**编译期**
 * 钉住:`AssetFacetOption` 多一个必填字段,那行 return 当场 tsc 红。
 */
const FacetOption = z.object({
  value: z.string(),
  label: z.string(),
  count: z.number().int().nonnegative(),
});

const FacetsEnvelope = itemEnvelope(
  z.object({ tools: z.array(FacetOption), models: z.array(FacetOption) })
);

export type AssetCollectionKind = 'label' | 'folder';

/**
 * 写面失败的判别值 —— UI 按它出文案,不要去解析 `message`。
 *
 * `failed` 是**唯一**的兜底桶(网络异常 / 500 / 信封漂形)。往里塞第二种可分辨
 * 的失败就等于退回「操作失败」那一句,而那一句对用户不产生任何下一步动作。
 */
export type AssetCollectionFailure =
  | 'duplicate_name'
  | 'limit_reached'
  | 'name_too_long'
  | 'empty_name'
  | 'not_found'
  | 'rate_limited'
  | 'unauthenticated'
  | 'failed';

export type AssetCollectionWriteResult =
  | { ok: true; taxon: Taxon }
  | { ok: false; reason: AssetCollectionFailure; message: string };

export type AssetCollectionDeleteResult =
  | { ok: true; id: string }
  | { ok: false; reason: AssetCollectionFailure; message: string };

export interface AssetCollectionView {
  kind: AssetCollectionKind;
  /** 服务端序:`(created_at, id)` 升序 —— 建了就不再挪位,改名也不重排。 */
  items: readonly Taxon[];
  /** 卡片菜单要按 id 反查名字;在这儿建一次,省得每个消费方各建一份 Map。 */
  byId: ReadonlyMap<string, Taxon>;
  /**
   * 每个集合里可见资产数(服务端权威口径,见 `TaxonWithCount`)。管理视图的
   * 卡片按它渲染 `N items`;写操作后不实时跟动,由装配层在进视图时 refresh。
   */
  counts: ReadonlyMap<string, number>;
  loading: boolean;
  /** 列表读失败。**不会**退化成空数组 —— 空列表与「你还没建过」长得一样。 */
  error: string | null;
  /** 未登录。与 error 分开:匿名访客该看到登录引导,不是「读取失败」。 */
  unauthenticated: boolean;
  refresh: () => Promise<void>;
  /** 成功后新行已并进 `items`(追加在末尾 = 服务端序)。 */
  create: (name: string) => Promise<AssetCollectionWriteResult>;
  /** 成功后就地替换,位置不动(服务端也不改 `created_at`)。 */
  rename: (id: string, name: string) => Promise<AssetCollectionWriteResult>;
  /**
   * 删定义行。**资产一行不动**:删标签 = 那批资产少一个标签,删文件夹 = 里面
   * 的资产回落 Unsorted。所以调用方删完要 `useAssetLibrary().refresh()`,并且
   * 当前筛选正好是这个 id 时得把筛选清掉,否则用户停在一个永远空的视图上。
   */
  remove: (id: string) => Promise<AssetCollectionDeleteResult>;
}

export interface AssetFacetsView {
  tools: readonly AssetFacetOption[];
  models: readonly AssetFacetOption[];
  loading: boolean;
  error: string | null;
  unauthenticated: boolean;
  /** 新产物落库后档位会变,但这里不订阅生成事件 —— 由调用方在需要时重取。 */
  refresh: () => Promise<void>;
}

export interface AssetCollectionsView {
  labels: AssetCollectionView;
  folders: AssetCollectionView;
  facets: AssetFacetsView;
}

/** 路径前缀。族的区分在 URL 上,body 里没有 kind 这个词(服务端同此约定)。 */
const KIND_PATH: Record<AssetCollectionKind, string> = {
  label: 'labels',
  folder: 'folders',
};

const KIND_NOUN: Record<AssetCollectionKind, string> = {
  label: '标签',
  folder: '文件夹',
};

/**
 * 失败 → 文案。收成 `Record<AssetCollectionFailure, …>` 是为了新增一种失败时
 * 这里当场 tsc 红,而不是落进某个默认分支变回「操作失败」。
 *
 * 每条都带**下一步动作**(换个名字 / 先删几个 / 过一秒再试),这正是拆开这
 * 八种失败的全部意义 —— 一句「操作失败」不能让用户做任何事。
 */
const FAILURE_MESSAGE: Record<
  AssetCollectionFailure,
  (noun: string) => string
> = {
  duplicate_name: (noun) => `已有同名${noun}(不区分大小写),换一个名字`,
  limit_reached: (noun) =>
    `${noun}最多 ${ASSET_TAXON_MAX_PER_USER} 个,先删掉一些再建`,
  name_too_long: (noun) => `${noun}名最多 ${ASSET_TAXON_NAME_MAX} 个字符`,
  empty_name: (noun) => `${noun}名不能为空`,
  not_found: (noun) => `这个${noun}已经不在了`,
  rate_limited: () => '操作太快了,过一秒再试',
  unauthenticated: () => '请先登录',
  failed: (noun) => `${noun}操作失败`,
};

function failWith(
  kind: AssetCollectionKind,
  reason: AssetCollectionFailure
): { ok: false; reason: AssetCollectionFailure; message: string } {
  return {
    ok: false,
    reason,
    message: FAILURE_MESSAGE[reason](KIND_NOUN[kind]),
  };
}

/** 空态常量:每次渲染新建一个 `[]` 会让下游的 memo 依赖每帧失效。 */
const NO_TAXA: readonly TaxonWithCount[] = Object.freeze([]);
const EMPTY_FACETS: AssetFacets = Object.freeze({
  tools: Object.freeze([]),
  models: Object.freeze([]),
});

interface AssetFacets {
  tools: readonly AssetFacetOption[];
  models: readonly AssetFacetOption[];
}

function parseTaxonList(payload: unknown): readonly TaxonWithCount[] | null {
  const parsed = TaxonListEnvelope.safeParse(payload);
  return parsed.success ? parsed.data.data : null;
}

/**
 * 档位**原样出**。这个函数体里不许出现 filter / sort / 去重 —— 理由见文件头注
 * 三。返回类型写成 `AssetFacets`(引用 `AssetFacetOption`)也是这里唯一把本地
 * zod 与那份零 import 的接口对齐的手段。
 */
function parseFacets(payload: unknown): AssetFacets | null {
  const parsed = FacetsEnvelope.safeParse(payload);
  return parsed.success ? parsed.data.data : null;
}

/**
 * HTTP 失败 → 判别值。
 *
 * 409 那一支最需要解释:重名与超限**同码**,只看 status 分不出来,而这两件事
 * 要对用户说的话完全相反(「换个名字」vs「先删几个」)。判据是服务端放在
 * `error.details.reason` 里的子码 —— 与路由 `WRITE_FAILURE` 表的键同一套值。
 *
 * 这里**不再解析 message**。早先那版按 `/limit/i` `/exist/i` 匹配英文文案,
 * 等于把给人看的句子当成了协议:服务端改一个词,前端就静默退化成「已有同名」,
 * 把一个其实该去清理列表的用户按在原地反复改名。
 *
 * 子码缺失(老部署、或将来有人漏传)时才用本地条目数兜底:手上已经 200 个了,
 * 这次 409 几乎只能是超限。猜错的代价只是一句文案。
 */
function classifyWriteFailure(
  status: number,
  reason: string | undefined,
  itemCount: number
): AssetCollectionFailure {
  if (status === 401) return 'unauthenticated';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  if (status === 409) {
    if (reason === 'limit_reached') return 'limit_reached';
    if (reason === 'duplicate_name') return 'duplicate_name';
    return itemCount >= ASSET_TAXON_MAX_PER_USER
      ? 'limit_reached'
      : 'duplicate_name';
  }
  /*
   * 400 在这四个端点只有一个成因:`TaxonMutation` 没过,即名字非法。而空名与
   * 超长在下面 `submit()` 里已经本地判掉了,能走到这里说明两边的长度口径漂了
   * (JS 的 `.length` 数 UTF-16 码元,库里的 `length()` 数字符),仍然归到长度
   * 这一条 —— 那是 400 唯一说得通的解释。
   */
  if (status === 400) return 'name_too_long';
  return 'failed';
}

/**
 * 一次写请求。**不解析成功体**,只把 payload 交回去 —— create/rename 收 `Taxon`、
 * delete 收 `{id}`,在这里泛化只会换来一层 zod 泛型体操。
 */
async function requestTaxon(
  url: string,
  init: RequestInit,
  itemCount: number
): Promise<
  { ok: true; payload: unknown } | { ok: false; reason: AssetCollectionFailure }
> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: 'failed' };
  }

  // 空 body / 坏 JSON 都会抛;接住之后走下面的 safeParse 兜底,不长成异常。
  const payload: unknown = await response.json().catch(() => undefined);
  if (response.ok) return { ok: true, payload };

  const parsed = ErrorEnvelope.safeParse(payload);
  // details 在契约里是 z.unknown(),这里只认「对象且带字符串 reason」这一种形状,
  // 其余(缺失/形状不对)一律当子码缺失,交给下面的兜底,不抛。
  const details = parsed.success ? parsed.data.error.details : undefined;
  const reason =
    typeof details === 'object' &&
    details !== null &&
    'reason' in details &&
    typeof (details as { reason: unknown }).reason === 'string'
      ? (details as { reason: string }).reason
      : undefined;
  return {
    ok: false,
    reason: classifyWriteFailure(response.status, reason, itemCount),
  };
}

interface RemoteState<T> {
  data: T;
  loading: boolean;
  error: string | null;
  unauthenticated: boolean;
}

interface RemoteResource<T> extends RemoteState<T> {
  reload: () => Promise<void>;
  /** 本地改写(写成功后把服务端回的那行并进来),并作废在飞的 GET。 */
  apply: (next: (prev: T) => T) => void;
  /** 读**已提交**的数据。回调里不能读闭包那一帧,它可能已经旧了。 */
  read: () => T;
}

type RemoteAction<T> =
  | { type: 'load-start' }
  | { type: 'load-ok'; data: T }
  | { type: 'load-error'; message: string }
  | { type: 'load-unauthenticated'; empty: T }
  /** `next` 必须是纯函数:StrictMode 下 reducer 会被跑两遍。 */
  | { type: 'apply'; next: (prev: T) => T };

/**
 * 取数壳的状态机。
 *
 * 用 reducer 而不是 `useState`,与 `use-asset-library.ts` 同源同因:四个字段
 * (data / loading / error / unauthenticated)必须**同时**换态 —— 一次
 * 401 要在把 error 清空的同一帧里立起 `unauthenticated`,分成几个 setState 就
 * 会有中间帧同时挂着「读取失败」和「请先登录」两条互相矛盾的话。
 *
 * 另一半原因是工程上的:`react-hooks/set-state-in-effect` 会拦下「effect 里
 * 同步 setState」,而首屏取数天然就是那个形状(effect → load → 立起 loading)。
 * 走 dispatch 是这条规则认可的写法,不必往 `eslint-suppressions.json` 里加行。
 */
function remoteReducer<T>(
  state: RemoteState<T>,
  action: RemoteAction<T>
): RemoteState<T> {
  switch (action.type) {
    case 'load-start':
      // 已经在飞就返回原对象:重复 dispatch 不该产出新引用,那会白刷一遍下游。
      return state.loading ? state : { ...state, loading: true };
    case 'load-ok':
      return {
        data: action.data,
        loading: false,
        error: null,
        unauthenticated: false,
      };
    case 'load-error':
      // data 原样留着:上一份列表仍是用户能看到的最好的东西,清空它只会在
      // 一次网络抖动之后把整列标签抹掉。
      return { ...state, loading: false, error: action.message };
    case 'load-unauthenticated':
      return {
        data: action.empty,
        loading: false,
        error: null,
        unauthenticated: true,
      };
    case 'apply':
      return { ...state, data: action.next(state.data) };
  }
}

/**
 * 三条 GET 共用的取数壳:401 分流、竞态防护、失败不退化成空态。
 *
 * 抽出来不是为了省行数,是为了让「401 不是错误」「读失败绝不给空数组」这两条
 * 只有一处实现 —— 它们各自都有一个具体的坏结局:前者让匿名访客看到一句红色的
 * 「读取失败」,后者把一次故障伪装成「你还没建过任何标签」,而用户接下来会在
 * 一个其实塞满标签的库上重建一遍,撞出一片 409。
 *
 * 四个入参必须是**稳定引用**(模块级函数/常量,或按值比较的字符串),否则
 * `load` 每帧换引用,下面那个 effect 就成了无限重取。
 */
function useRemoteResource<T>(
  url: string,
  parse: (payload: unknown) => T | null,
  empty: T,
  errorMessage: string
): RemoteResource<T> {
  // 初值就是 `loading: true`:首屏骨架不等第一次 effect 跑完才立起来,
  // 否则挂载后的第一帧是一份「空列表且不在加载」——那正是空态的样子。
  const [state, dispatch] = useReducer(remoteReducer<T>, undefined, () => ({
    data: empty,
    loading: true,
    error: null,
    unauthenticated: false,
  }));

  /*
   * 竞态防护用递增序号而不是布尔:同一实例里会连发多次(首屏 + 每次 refresh +
   * 写之后的补取),必须让最后发出的那次才落地,否则慢请求晚到会盖掉新结果。
   * 写操作也会 `+1`(见 `apply`),于是「GET 发出时还不知道这次写」的旧 payload
   * 落不下来 —— 那正是「刚建的标签闪了一下就没了」的成因。
   */
  const seqRef = useRef(0);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    dispatch({ type: 'load-start' });

    try {
      const response = await fetch(url, {
        cache: 'no-store',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      // 晚到的旧请求不许写 state。
      if (seq !== seqRef.current) return;

      // 匿名访客不是故障:这些列表本来就要登录才有内容。
      if (response.status === 401) {
        dispatch({ type: 'load-unauthenticated', empty });
        return;
      }

      const payload: unknown = await response.json().catch(() => undefined);
      if (seq !== seqRef.current) return;

      // 三条失败路径(非 200 / 信封漂形 / 下面的网络异常)共用一句文案:
      // 对用户而言它们的下一步动作完全相同,分开报只是多三种说法。
      const parsed = response.ok ? parse(payload) : null;
      if (parsed === null) {
        dispatch({ type: 'load-error', message: errorMessage });
        return;
      }
      dispatch({ type: 'load-ok', data: parsed });
    } catch {
      if (seq !== seqRef.current) return;
      dispatch({ type: 'load-error', message: errorMessage });
    }
  }, [url, parse, empty, errorMessage]);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = useCallback(
    (next: (prev: T) => T) => {
      const wasLoading = stateRef.current.loading;
      seqRef.current += 1;
      dispatch({ type: 'apply', next });
      /*
       * 刚被作废的那次 GET 是在这次写**之前**发出的,拿不到这一行。不补一次的话
       * 列表会永远停在「只剩我刚建的这一个」——首屏还没回来就点了 Create 时。
       * 不在飞就什么都不做:手上这份已经是最新的,再取一次纯属浪费。
       */
      if (wasLoading) void load();
    },
    [load]
  );

  const read = useCallback(() => stateRef.current.data, []);

  return { ...state, reload: load, apply, read };
}

/**
 * 就地替换或追加。create(新 id)与 rename(旧 id)因此共用一条落地路径。
 * 写端点回的是不带 count 的 `Taxon`:rename 不改归属,沿用旧 count;
 * create 的权威计数就是 0(不是「未知」)。
 */
function upsertTaxon(
  items: readonly TaxonWithCount[],
  taxon: Taxon
): TaxonWithCount[] {
  const index = items.findIndex((item) => item.id === taxon.id);
  if (index < 0) return [...items, { ...taxon, count: 0 }];
  const next = [...items];
  next[index] = { ...taxon, count: items[index].count };
  return next;
}

function useTaxonCollection(kind: AssetCollectionKind): AssetCollectionView {
  const noun = KIND_NOUN[kind];
  const basePath = `/api/assets/${KIND_PATH[kind]}`;
  const { data, loading, error, unauthenticated, reload, apply, read } =
    useRemoteResource<readonly TaxonWithCount[]>(
      basePath,
      parseTaxonList,
      NO_TAXA,
      `${noun}读取失败`
    );

  /**
   * create 与 rename 的唯一差别是 URL 与方法,所以只写一遍。
   *
   * 长度**本地判**:前后端用的是同一个 `TaxonName`(`.trim().min(1).max(100)`),
   * 「名字太长」。重名反过来 —— 本地列表可能是旧的,而且「纯大小写改名不算
   * 重名」这条规则只在服务端有一份实现,搬过来就是第二处会漂的判重。
   */
  const submit = useCallback(
    async (
      url: string,
      method: 'POST' | 'PATCH',
      rawName: string
    ): Promise<AssetCollectionWriteResult> => {
      const name = rawName.trim();
      if (name.length === 0) return failWith(kind, 'empty_name');
      if (name.length > ASSET_TAXON_NAME_MAX) {
        return failWith(kind, 'name_too_long');
      }

      const result = await requestTaxon(
        url,
        {
          method,
          headers: { 'content-type': 'application/json' },
          // 送修剪后的名字:服务端也 trim,但两边落库的字节串因此不必赌。
          body: JSON.stringify({ name }),
        },
        read().length
      );
      if (!result.ok) return failWith(kind, result.reason);

      const parsed = TaxonEnvelope.safeParse(result.payload);
      if (!parsed.success) return failWith(kind, 'failed');

      const taxon = parsed.data.data;
      apply((prev) => upsertTaxon(prev, taxon));
      return { ok: true, taxon };
    },
    [kind, apply, read]
  );

  const create = useCallback(
    (name: string) => submit(basePath, 'POST', name),
    [basePath, submit]
  );

  const rename = useCallback(
    async (id: string, name: string) => {
      const result = await submit(
        `${basePath}/${encodeURIComponent(id)}`,
        'PATCH',
        name
      );
      // 服务端说这行不存在(或不是你的)⇒ 本地列表停在过去了,当场摘掉。
      // 留着的话用户会对着一个已经不存在的条目反复改名,每次都收到同一句报错。
      if (!result.ok && result.reason === 'not_found') {
        apply((prev) => prev.filter((item) => item.id !== id));
      }
      return result;
    },
    [basePath, submit, apply]
  );

  const remove = useCallback(
    async (id: string): Promise<AssetCollectionDeleteResult> => {
      const result = await requestTaxon(
        `${basePath}/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
        read().length
      );

      if (!result.ok) {
        // 404 = 已经没了(或从来不是你的)。目标态已达成,本地照样摘掉;
        // 但仍返回失败,让 UI 说得出「这个标签已经不在了」而不是假装刚删成功。
        if (result.reason === 'not_found') {
          apply((prev) => prev.filter((item) => item.id !== id));
        }
        return failWith(kind, result.reason);
      }

      const parsed = TaxonDeletedEnvelope.safeParse(result.payload);
      if (!parsed.success) return failWith(kind, 'failed');

      const removedId = parsed.data.data.id;
      apply((prev) => prev.filter((item) => item.id !== removedId));
      return { ok: true, id: removedId };
    },
    [kind, basePath, apply, read]
  );

  const byId = useMemo(
    () => new Map(data.map((item) => [item.id, item] as const)),
    [data]
  );

  const counts = useMemo(
    () => new Map(data.map((item) => [item.id, item.count] as const)),
    [data]
  );

  return useMemo(
    () => ({
      kind,
      items: data,
      byId,
      counts,
      loading,
      error,
      unauthenticated,
      refresh: reload,
      create,
      rename,
      remove,
    }),
    [
      kind,
      data,
      byId,
      counts,
      loading,
      error,
      unauthenticated,
      reload,
      create,
      rename,
      remove,
    ]
  );
}

function useAssetFacets(): AssetFacetsView {
  const { data, loading, error, unauthenticated, reload } =
    useRemoteResource<AssetFacets>(
      '/api/assets/facets',
      parseFacets,
      EMPTY_FACETS,
      '筛选档位读取失败'
    );

  return useMemo(
    () => ({
      tools: data.tools,
      models: data.models,
      loading,
      error,
      unauthenticated,
      refresh: reload,
    }),
    [data, loading, error, unauthenticated, reload]
  );
}

/**
 * 挂载即并发发出三条 GET(labels / folders / facets)。
 *
 * 不做懒加载:三份都是每用户的小全量表,而它们的消费方分散在卡片菜单、批量条、
 * Filters 三处 —— 等用户点开才取,每一处都会先闪一下空列表。真要省这三条请求,
 * 该做的是让 `AssetLibrary` 只挂一次并经 context 下发,而不是把取数时机推迟。
 */
export function useAssetCollections(): AssetCollectionsView {
  const labels = useTaxonCollection('label');
  const folders = useTaxonCollection('folder');
  const facets = useAssetFacets();

  return useMemo(
    () => ({ labels, folders, facets }),
    [labels, folders, facets]
  );
}
