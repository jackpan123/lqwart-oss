/**
 * Create Video 那两条路由背后的**分叉件**闸 —— 一次请求到底摆哪一面。
 *
 * 这个文件只测「选面」这一件事,不测面本身长什么样(外壳有
 * tests/blocks/runtime-workbench.test.tsx,解析器有
 * tests/platform/runtime-model-route.test.ts)。它要钉死的是四条在灰度期
 * 一旦漂掉就会**安静出事**的事:
 *
 *    多一个 prop、少一个 prop,都会让「回滚」变成「换了另一种新面」。
 * ② **两条取数各自单发**。闸开时不许再去拉老模型池(白花一次库查询,还会
 *    让老池的缓存态影响新面);闸关时不许拉快照(那是灰度外的人不该触发的
 *    投影)。这里靠「另一个 loader 的调用数必须为 0」钉住。
 * ③ **快照炸了要退回老面,而不是半张新面**。加载器在 Task 9 是「任一环出错
 *    就整体拒绝」,所以这里只可能拿到「完整快照」或「异常」;异常时必须回到
 *    ① 那条一模一样的老面,并且只打一条**摘要**日志。
 * ④ **`redirect()` / `notFound()` 不能被 catch 吞掉**。Next 用抛异常实现这两条
 *    控制流;把它们写进那个 try 里,一次正常的重定向会被当成「快照加载失败」
 *    ——用户看到的是老面,而不是他点的那个模型,且日志会一直报「快照不可用」。
 *    这里用「抛哨兵错误」的假件模拟 Next 的行为,并核对它们真的逃出去了。
 *
 * 依赖全部注入:闸、老模型池、快照、解析器、两条导航、日志。真件在
 * `DEFAULT_DEPS` 里接好,本文件只测接线逻辑本身 —— 所以上面那些用例调的都是
 * 双参的 `renderCreateVideoEntry`。页面用的是**单参**的 `CreateVideoEntry`,
 * 它单独有一节(⑥):那一节要钉的正是「注入口没有挂在 React Flight 传给服务端
 * 组件的第二个实参上」。
 */
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import type { RuntimeModelRouteResolution } from '@/platform/runtime/model-route';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CreateVideoEntryDeps } from '@/shared/blocks/runtime-workbench/create-video-entry';
import type {
  RuntimeCatalogModel,
  RuntimeCatalogSnapshot,
} from '@/shared/contracts/runtime-catalog';
import type {
  CompiledClientModelDefinition,
  CompiledClientToolDefinition,
} from '@/shared/contracts/tool-definition';
import type { VideoModel } from '@/shared/models/video-catalog';

/*
 * `@/core/i18n/navigation` 在 vitest(node)下装不起来 —— next-intl 的
 * createNavigation 会去它自己那层 node_modules 里找 `next/navigation`,pnpm
 * 的隔离目录里没有。被测件只用它的两个函数,而本文件全程注入假件,所以这里
 * 换成一个不做事的替身:目的是让**模块能被 import**,不是替被测逻辑作答。
 */
vi.mock('@/core/i18n/navigation', () => ({
  redirect: vi.fn(),
  getPathname: vi.fn(),
}));

/*
 * ⑥ 那一节要问的是「单参壳到底用的是不是 `DEFAULT_DEPS`」,而 `DEFAULT_DEPS`
 * 是在**模块求值时**从这两个模块里取的真件。所以这里只换掉它取的那两个函数
 * (其余导出照原样保留:同一个模块里还有别人要用的东西),闸一律回「关」,
 * 老池回一个**只有这里认得的**数组 —— 于是「渲染出来的池来自签入的接法,
 * 还是来自硬塞进去的第二个实参」一眼可辨。
 */
vi.mock('@/shared/models/runtime-flags', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getCurrentRuntimeWorkbenchGate: vi.fn(async () => ({
    enabled: false,
    decisions: [],
  })),
}));
vi.mock('@/shared/models/video-catalog', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchVideoModelCatalog: vi.fn(async () => MODULE_POOL),
}));

const { CreateVideoEntry, renderCreateVideoEntry, defaultReleaseSha } =
  await import('@/shared/blocks/runtime-workbench/create-video-entry');
const { RuntimeWorkbench } = await import(
  '@/shared/blocks/runtime-workbench/runtime-workbench'
);
const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);
const { videoToolBySlug } = await import('@/shared/blocks/video-suite/data');

/* ------------------------------------------------------------------ *
 * 夹具
 * ------------------------------------------------------------------ */

const TOOL_ID = 'create-video';
const LOCALE = 'en';
const BASE_PATH = '/en/suite/create-video';

/** 老池里的一条:只有 slug / routeSlug 参与分叉判定,别的字段不看。 */
const legacyModel = (slug: string, routeSlug: string): VideoModel =>
  ({ slug, routeSlug, name: slug, credits: 1, unit: 'second' }) as VideoModel;

const LEGACY_MODELS: VideoModel[] = [
  legacyModel('seedance-2.0', 'byte-plus-seedance-2'),
  legacyModel('veo-3-1', 'google-veo-3-1'),
];

/** 模块级假池(见上面那条 vi.mock):**不同的对象**,身份即证据。 */
const MODULE_POOL: VideoModel[] = [
  legacyModel('module-level-pool', 'module-level-pool'),
];

const catalogModel = (
  model: Pick<RuntimeCatalogModel, 'modelId' | 'routeSlug'> &
    Partial<RuntimeCatalogModel>
): RuntimeCatalogModel => ({
  displayName: model.routeSlug,
  lifecycle: 'live',
  compatibility: 'adapter-required',
  previewable: true,
  selectable: false,
  routeReady: true,
  activePrice: null,
  blockReasons: ['DEFINITION_INCOMPATIBLE'],
  definition: undefined as unknown as CompiledClientModelDefinition,
  ...model,
});

const SEEDANCE = catalogModel({
  modelId: 'seedance-2.0',
  routeSlug: 'byte-plus-seedance-2',
});

const snapshotOf = (
  overrides: Partial<RuntimeCatalogSnapshot> = {}
): RuntimeCatalogSnapshot => ({
  schemaVersion: 1,
  toolId: TOOL_ID,
  capability: 'video.t2v',
  definitionVersion: 'pilot-v1',
  catalogVersion: 'catalog-hash',
  generatedAt: '2026-08-20T00:00:00.000Z',
  cacheTag: 'runtime-catalog:create-video:pilot-v1',
  defaultModelId: null,
  defaultPreviewModelId: SEEDANCE.modelId,
  toolDefinition: undefined as unknown as CompiledClientToolDefinition,
  models: [SEEDANCE],
  ...overrides,
});

/* ------------------------------------------------------------------ *
 * 假依赖 —— 两条导航照 Next 的做法抛
 * ------------------------------------------------------------------ */

class RedirectSignal extends Error {
  constructor() {
    super('NEXT_REDIRECT');
  }
}
class NotFoundSignal extends Error {
  constructor() {
    super('NEXT_HTTP_ERROR_FALLBACK;404');
  }
}

interface Harness {
  deps: CreateVideoEntryDeps;
  gate: ReturnType<typeof vi.fn>;
  loadLegacyModels: ReturnType<typeof vi.fn>;
  loadSnapshot: ReturnType<typeof vi.fn>;
  resolveRoute: ReturnType<typeof vi.fn>;
  redirect: ReturnType<typeof vi.fn>;
  notFound: ReturnType<typeof vi.fn>;
  pathnameFor: ReturnType<typeof vi.fn>;
  logError: ReturnType<typeof vi.fn>;
  releaseSha: ReturnType<typeof vi.fn>;
}

function harness(options: {
  enabled: boolean;
  snapshot?: RuntimeCatalogSnapshot | Error;
  resolution?: RuntimeModelRouteResolution;
}): Harness {
  const gate = vi.fn(async () => ({ enabled: options.enabled }));
  const loadLegacyModels = vi.fn(async () => LEGACY_MODELS);
  const loadSnapshot = vi.fn(async () => {
    if (options.snapshot instanceof Error) throw options.snapshot;
    return options.snapshot ?? snapshotOf();
  });
  const resolveRoute = vi.fn(
    () =>
      options.resolution ?? {
        kind: 'render' as const,
        modelId: SEEDANCE.modelId,
      }
  );
  const redirect = vi.fn(() => {
    throw new RedirectSignal();
  });
  const notFound = vi.fn(() => {
    throw new NotFoundSignal();
  });
  const pathnameFor = vi.fn(() => BASE_PATH);
  const logError = vi.fn();
  const releaseSha = vi.fn(() => 'abc123');

  return {
    gate,
    loadLegacyModels,
    loadSnapshot,
    resolveRoute,
    redirect,
    notFound,
    pathnameFor,
    logError,
    releaseSha,
    deps: {
      gate,
      loadLegacyModels,
      loadSnapshot,
      resolveRoute,
      redirect,
      notFound,
      pathnameFor,
      logError,
      releaseSha,
    } as unknown as CreateVideoEntryDeps,
  };
}

const asElement = (node: ReactNode): ReactElement<Record<string, unknown>> => {
  if (!isValidElement(node)) throw new Error('expected a React element');
  return node as ReactElement<Record<string, unknown>>;
};

let tool: unknown;
beforeEach(() => {
  tool = videoToolBySlug(TOOL_ID);
});

/* ------------------------------------------------------------------ *
 * ------------------------------------------------------------------ */

describe('CreateVideoEntry:闸关时与今天的 legacy 面逐字相同', () => {
  it('裸路由:只拉老池,渲染 <VideoWorkbench tool models />', async () => {
    const h = harness({ enabled: false });

    const element = asElement(
      await renderCreateVideoEntry({ locale: LOCALE }, h.deps)
    );

    expect(element.type).toBe(VideoWorkbench);
    expect(element.props.tool).toBe(tool);
    expect(element.props.models).toBe(LEGACY_MODELS);
    // 裸页今天不传 activeSlug —— 多传一个 undefined 也算漂移,这里按键核。
    expect(Object.keys(element.props).sort()).toEqual([
      'models',
      'startFrameModels',
      'tool',
    ]);

    expect(h.gate).toHaveBeenCalledTimes(1);
    expect(h.gate).toHaveBeenCalledWith(TOOL_ID);
    expect(h.loadLegacyModels).toHaveBeenCalledTimes(2);
    expect(h.loadLegacyModels).toHaveBeenCalledWith('video.t2v');
    expect(h.loadLegacyModels).toHaveBeenCalledWith('video.i2v');
    expect(element.props.startFrameModels).toBe(LEGACY_MODELS);
    // 灰度外的人不该触发新投影。
    expect(h.loadSnapshot).not.toHaveBeenCalled();
    expect(h.resolveRoute).not.toHaveBeenCalled();
    expect(h.redirect).not.toHaveBeenCalled();
    expect(h.notFound).not.toHaveBeenCalled();
  });

  it('深链:老池里能对上的段 → activeSlug 用池里的 canonical slug', async () => {
    const h = harness({ enabled: false });

    const element = asElement(
      await renderCreateVideoEntry(
        { locale: LOCALE, requestedModel: 'byte-plus-seedance-2' },
        h.deps
      )
    );

    expect(element.type).toBe(VideoWorkbench);
    expect(element.props.activeSlug).toBe('seedance-2.0');
    expect(element.props.models).toBe(LEGACY_MODELS);
    expect(h.loadSnapshot).not.toHaveBeenCalled();
  });

  it('深链:老池里没有的段 → 渲染裸路由那一面,不 notFound(LQW-150)', async () => {
    const h = harness({ enabled: false });

    const element = asElement(
      await renderCreateVideoEntry(
        { locale: LOCALE, requestedModel: 'not-a-model' },
        h.deps
      )
    );

    expect(element.type).toBe(VideoWorkbench);
    expect(element.props.tool).toBe(tool);
    expect(element.props.models).toBe(LEGACY_MODELS);
    expect(Object.keys(element.props).sort()).toEqual([
      'models',
      'startFrameModels',
      'tool',
    ]);
    expect(h.notFound).not.toHaveBeenCalled();
    expect(h.loadSnapshot).not.toHaveBeenCalled();
    expect(h.redirect).not.toHaveBeenCalled();
  });

  it('深链:设计稿改名的旧段(ltx2-3)→ 跳到池里的新段(LQW-78)', async () => {
    const h = harness({ enabled: false });
    h.loadLegacyModels.mockResolvedValue([
      ...LEGACY_MODELS,
      legacyModel('ltx-2.5', 'ltx2-5'),
      legacyModel('ltx-2.5-a2v', 'ltx2-5-a2v'),
    ]);

    await expect(
      renderCreateVideoEntry(
        { locale: LOCALE, requestedModel: 'ltx2-3' },
        h.deps
      )
    ).rejects.toBeInstanceOf(RedirectSignal);
    expect(h.redirect).toHaveBeenCalledWith({
      href: '/suite/create-video/ltx2-5',
      locale: LOCALE,
    });

    await expect(
      renderCreateVideoEntry(
        { locale: LOCALE, requestedModel: 'ltx2-3-a2v' },
        h.deps
      )
    ).rejects.toBeInstanceOf(RedirectSignal);
    expect(h.redirect).toHaveBeenLastCalledWith({
      href: '/suite/create-video/ltx2-5-a2v',
      locale: LOCALE,
    });
    expect(h.notFound).not.toHaveBeenCalled();
  });

  it('深链:别名目标不在池里 / 未知段 → 渲染裸路由那一面(不跳、不 notFound)', async () => {
    const h = harness({ enabled: false });

    for (const requestedModel of ['ltx2-3', 'foo']) {
      const element = asElement(
        await renderCreateVideoEntry({ locale: LOCALE, requestedModel }, h.deps)
      );
      expect(element.type).toBe(VideoWorkbench);
      expect(element.props.models).toBe(LEGACY_MODELS);
      expect(Object.keys(element.props).sort()).toEqual([
        'models',
        'startFrameModels',
        'tool',
      ]);
    }

    expect(h.notFound).not.toHaveBeenCalled();
    expect(h.redirect).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------ *
 * ② 闸开 = 只拉快照
 * ------------------------------------------------------------------ */

describe('CreateVideoEntry:闸开时只走新链路', () => {
  it('render 判定 → 外壳拿到那份快照本身、模型 id、语言前缀与提示', async () => {
    const snapshot = snapshotOf();
    const h = harness({ enabled: true, snapshot });

    const element = asElement(
      await renderCreateVideoEntry(
        {
          locale: LOCALE,
          requestedModel: 'byte-plus-seedance-2',
          modelNotice: 'retired',
        },
        h.deps
      )
    );

    expect(element.type).toBe(RuntimeWorkbench);
    // 快照必须是**同一个对象**:复制一份等于让外壳与解析器看的不是一份东西。
    expect(element.props.snapshot).toBe(snapshot);
    expect(element.props.activeModelId).toBe(SEEDANCE.modelId);
    expect(element.props.routeBasePath).toBe(BASE_PATH);
    expect(element.props.notice).toBe('retired');
    expect(element.props.mode).toBe('shadow');
    /*
     * 发布 SHA 从服务端一路传到外壳的根节点(data-release-sha)。外壳是
     * 'use client' 的,它自己去读 `process.env` 只会得到「构建期有没有内联
     * 成功」这个运行期谜题;在这里传下去,则是一条能被逐段核对的线。
     */
    expect(element.props.releaseSha).toBe('abc123');
    // 外壳只在挂载时播一次种;key 不跟着模型走的话,换模型不会重播种。
    expect(element.key).toBe(SEEDANCE.modelId);

    expect(h.pathnameFor).toHaveBeenCalledWith({
      href: '/suite/create-video',
      locale: LOCALE,
    });
    // 受众恒为暗发布:传 public 会让「摆得出、点不了」的模型直接 404。
    expect(h.resolveRoute).toHaveBeenCalledTimes(1);
    expect(h.resolveRoute).toHaveBeenCalledWith(
      snapshot,
      'byte-plus-seedance-2',
      'shadow'
    );
    // 闸开时老池一次都不拉。
    expect(h.loadLegacyModels).not.toHaveBeenCalled();
    expect(h.loadSnapshot).toHaveBeenCalledTimes(1);
    expect(h.loadSnapshot).toHaveBeenCalledWith(TOOL_ID);
    expect(h.gate).toHaveBeenCalledTimes(1);
  });

  it('裸路由 → 转到「被核对过的预览默认」的 slug(目标不含用户输入)', async () => {
    const h = harness({ enabled: true });

    await expect(
      renderCreateVideoEntry({ locale: LOCALE }, h.deps)
    ).rejects.toBeInstanceOf(RedirectSignal);

    expect(h.redirect).toHaveBeenCalledTimes(1);
    expect(h.redirect).toHaveBeenCalledWith({
      href: '/suite/create-video/byte-plus-seedance-2',
      locale: LOCALE,
    });
    expect(h.resolveRoute).not.toHaveBeenCalled();
    expect(h.loadLegacyModels).not.toHaveBeenCalled();
  });

  it('裸路由 + 该受众没有预览默认 → notFound(不摆一张空面)', async () => {
    const h = harness({
      enabled: true,
      snapshot: snapshotOf({ defaultPreviewModelId: null }),
    });

    await expect(
      renderCreateVideoEntry({ locale: LOCALE }, h.deps)
    ).rejects.toBeInstanceOf(NotFoundSignal);

    expect(h.notFound).toHaveBeenCalledTimes(1);
    expect(h.redirect).not.toHaveBeenCalled();
  });

  it('裸路由 + 默认指着快照里没有的模型 → notFound(不凭 id 猜 slug)', async () => {
    const h = harness({
      enabled: true,
      snapshot: snapshotOf({ defaultPreviewModelId: 'model-that-left' }),
    });

    await expect(
      renderCreateVideoEntry({ locale: LOCALE }, h.deps)
    ).rejects.toBeInstanceOf(NotFoundSignal);

    expect(h.notFound).toHaveBeenCalledTimes(1);
    expect(h.redirect).not.toHaveBeenCalled();
  });

  it('redirect 判定 → 带上白名单里的那一句提示转过去', async () => {
    const h = harness({
      enabled: true,
      resolution: {
        kind: 'redirect',
        routeSlug: 'byte-plus-seedance-2',
        notice: 'retired',
      },
    });

    await expect(
      renderCreateVideoEntry(
        { locale: LOCALE, requestedModel: 'kling-1-5' },
        h.deps
      )
    ).rejects.toBeInstanceOf(RedirectSignal);

    expect(h.redirect).toHaveBeenCalledWith({
      href: '/suite/create-video/byte-plus-seedance-2?model_notice=retired',
      locale: LOCALE,
    });
    // 用户输入的那一段一个字都不能进目标。
    expect(String(h.redirect.mock.calls[0]?.[0]?.href)).not.toContain(
      'kling-1-5'
    );
  });

  it('not_found 判定 → notFound', async () => {
    const h = harness({
      enabled: true,
      resolution: { kind: 'not_found' },
    });

    await expect(
      renderCreateVideoEntry(
        { locale: LOCALE, requestedModel: '//evil.example.com' },
        h.deps
      )
    ).rejects.toBeInstanceOf(NotFoundSignal);

    expect(h.notFound).toHaveBeenCalledTimes(1);
    expect(h.redirect).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------ *
 * ③ 快照炸了 → 退回老面,只打一条摘要
 * ------------------------------------------------------------------ */

describe('CreateVideoEntry:快照不可用时退回老面', () => {
  it('返回的是①那条一模一样的老面,不是半张新面', async () => {
    const h = harness({
      enabled: true,
      snapshot: new Error('projection failed for tool create-video'),
    });

    const element = asElement(
      await renderCreateVideoEntry({ locale: LOCALE }, h.deps)
    );

    expect(element.type).toBe(VideoWorkbench);
    expect(element.props.tool).toBe(tool);
    expect(element.props.models).toBe(LEGACY_MODELS);
    expect(Object.keys(element.props).sort()).toEqual([
      'models',
      'startFrameModels',
      'tool',
    ]);
    expect(h.loadLegacyModels).toHaveBeenCalledWith('video.t2v');
    expect(h.loadLegacyModels).toHaveBeenCalledWith('video.i2v');
    expect(element.props.startFrameModels).toBe(LEGACY_MODELS);
    // 解析器/导航一条都不许在这条路径上跑。
    expect(h.resolveRoute).not.toHaveBeenCalled();
    expect(h.redirect).not.toHaveBeenCalled();
    expect(h.notFound).not.toHaveBeenCalled();
  });

  it('深链上炸了也退回老面,并保留 activeSlug 的老解析', async () => {
    const h = harness({
      enabled: true,
      snapshot: new Error('projection failed'),
    });

    const element = asElement(
      await renderCreateVideoEntry(
        { locale: LOCALE, requestedModel: 'byte-plus-seedance-2' },
        h.deps
      )
    );

    expect(element.type).toBe(VideoWorkbench);
    expect(element.props.activeSlug).toBe('seedance-2.0');
  });

  it('只打一条摘要日志:有 message,没有栈、没有整个 error 转储', async () => {
    const boom = new Error('projection failed for tool create-video');
    const h = harness({ enabled: true, snapshot: boom });

    await renderCreateVideoEntry({ locale: LOCALE }, h.deps);

    expect(h.logError).toHaveBeenCalledTimes(1);
    const [message] = h.logError.mock.calls[0] as [string];
    expect(typeof message).toBe('string');
    expect(message).toContain('[create-video-entry]');
    expect(message).toContain('runtime snapshot unavailable');
    expect(message).toContain(boom.message);
    // 一行摘要:栈会带文件路径与内部调用链,而这条日志会进第三方 sink。
    expect(message).not.toContain('\n');
    expect(message).not.toContain(boom.stack ?? '<no stack>');
  });

  it('非 Error 抛出物不会把它自己序列化进日志', async () => {
    const h = harness({ enabled: true });
    h.loadSnapshot.mockImplementation(async () => {
      throw { secret: 'connection string with a password' };
    });

    await renderCreateVideoEntry({ locale: LOCALE }, h.deps);

    expect(h.logError).toHaveBeenCalledTimes(1);
    const [message] = h.logError.mock.calls[0] as [string];
    expect(message).not.toContain('password');
    expect(message).toContain('unknown');
  });

  it('redirect / notFound 的控制流异常不会被当成快照失败吞掉', async () => {
    // 快照本身是好的,但下游 redirect 抛 NEXT_REDIRECT —— 它必须逃出去。
    const h = harness({ enabled: true });

    await expect(
      renderCreateVideoEntry({ locale: LOCALE }, h.deps)
    ).rejects.toBeInstanceOf(RedirectSignal);

    expect(h.logError).not.toHaveBeenCalled();
    expect(h.loadLegacyModels).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------ *
 * ⑤ 签入的那份真实接法:发布 SHA 从构建期注入里读
 * ------------------------------------------------------------------ */

describe('defaultReleaseSha:DEFAULT_DEPS 里那一根接线', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('构建期注入了就用它', () => {
    vi.stubEnv('LQWART_RELEASE_SHA', 'abc123');
    expect(defaultReleaseSha()).toBe('abc123');
  });

  it('没注入是 unknown —— 一个诊断字段不许把页面弄崩', () => {
    vi.stubEnv('LQWART_RELEASE_SHA', undefined);
    expect(defaultReleaseSha()).toBe('unknown');
  });
});

/* ------------------------------------------------------------------ *
 * ⑥ 页面用的那一个:单参壳
 * ------------------------------------------------------------------ */

describe('CreateVideoEntry:页面调的那个单参壳', () => {
  it('恰好一个形参', () => {
    /*
     * 注入口曾经是「第二个带默认值的参数」,那等于把「生产恒用签入的接法」押在
     * 「React Flight 调服务端组件时第二个实参恒为 undefined」上 —— 那不是写下来
     * 的契约。
     *
     * ⚠️ 这一条只是**形状**:JS 的 `length` 不数带默认值的参数,`(props, deps =
     * DEFAULT_DEPS)` 的 length 同样是 1(实测过)。真正能分辨这两种写法的是
     * 下面那条行为用例 —— 这一条留着是为了让「又长出第二个显式参数」当场红。
     */
    expect(CreateVideoEntry.length).toBe(1);
  });

  it('用的是 DEFAULT_DEPS:硬塞第二个实参进来也换不掉任何一根接线', async () => {
    const h = harness({ enabled: true });
    // 绕过类型层硬塞 —— 模拟「运行时真有人传了第二个实参」。
    const callWithExtraArgument = CreateVideoEntry as unknown as (
      props: { locale: string },
      deps: CreateVideoEntryDeps
    ) => Promise<ReactNode>;

    const element = asElement(
      await callWithExtraArgument({ locale: LOCALE }, h.deps)
    );

    // 闸走的是模块级真件(被 mock 成「关」)→ 老面;池是模块级那一个。
    expect(element.type).toBe(VideoWorkbench);
    expect(element.props.models).toBe(MODULE_POOL);
    // 硬塞进来的那份假件一次都没被碰过。
    expect(h.gate).not.toHaveBeenCalled();
    expect(h.loadLegacyModels).not.toHaveBeenCalled();
    expect(h.loadSnapshot).not.toHaveBeenCalled();
  });
});
