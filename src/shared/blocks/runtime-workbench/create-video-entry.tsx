/**
 * Create Video 的**分叉件** —— 一次请求到底摆哪一面。
 *
 * `/suite/create-video` 与 `/suite/create-video/{model}` 两条路由都只做「解析段 +
 * 交给这里」,分支全在这一个文件里。两条路由各写一遍判据的结果是可预见的:
 * 裸页与深链会在某次改动后走上两套灰度语义,而这种偏差没有任何报错 —— 它表现
 * 为「有的人从首页进是新面、从深链进是老面」。
 *
 * ## 四条纪律
 *
 * ① **闸关 = 可执行共享面板。** 专用面板与 JSON 暗发布运行时保持独立分支；
 *   起止帧模式读取真实 i2v 目录，不拿 t2v 的价格和能力充当供给。
 *
 * ② **各能力目录单发。** 闸开时不拉专用面板目录；闸关时不碰快照投影。
 *   闸与快照每请求至多一次，专用分支的 t2v/i2v 目录各查询一次。
 *
 * ③ **快照炸了退回老面,而不是半张新面。** Task 9 的加载器是「任一环出错就整体
 *   拒绝」,所以这里只可能拿到完整快照或异常;异常时回到①那条老面,并且只打
 *   一条**摘要**日志(这条日志会进第三方 sink,不放栈、不放请求体)。
 *
 * ④ **`redirect()` / `notFound()` 必须在那个 catch 之外。** Next 用抛异常实现这
 *   两条控制流。把它们包进 try 里,一次正常的重定向会被当成「快照加载失败」——
 *   用户看到的是老面而不是他点的模型,日志还会一直报「快照不可用」,而真正的
 *   故障(如果有)就此被这条假象盖住。
 *
 * ## 为什么依赖是注入的
 *
 * 这个文件里没有算法,只有接线;而接线错误(拉错了池、受众传成 public、把
 * redirect 包进 catch)全都不会报错,只会**安静地少一层保护**。注入之后这些接线
 * 能被逐条钉死,而 `DEFAULT_DEPS` 就是那份签入的真实接法。
 *
 * 对外因此是**两个**入口:页面用单参的 `CreateVideoEntry`(恒用 `DEFAULT_DEPS`),
 * 注入用双参的 `renderCreateVideoEntry` —— 为什么不写成一个带默认值的第二参数,
 * 见 `CreateVideoEntry` 上方的注释。
 */
import 'server-only';

import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { traceRead } from '@/platform/performance/response-timing';
import {
  resolveRuntimeModelRoute,
  type RuntimeModelRouteResolution,
} from '@/platform/runtime/model-route';

import { getPathname, redirect } from '@/core/i18n/navigation';
import { VIDEO_ROUTE_ALIASES } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { findVideoModelBySegment } from '@/shared/blocks/video-suite/model-route';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import type { RuntimeCatalogSnapshot } from '@/shared/contracts/runtime-catalog';
import {
  fetchRuntimeCatalogSnapshot,
  type RuntimeCatalogToolId,
} from '@/shared/models/runtime-catalog';
import {
  getCurrentRuntimeWorkbenchGate,
  type RuntimeWorkbenchToolId,
} from '@/shared/models/runtime-flags';
import {
  fetchVideoModelCatalog,
  type VideoModel,
  type VideoPoolCapability,
} from '@/shared/models/video-catalog';

import type { RouteNoticeKind } from './route-notice';
import { RuntimeWorkbench } from './runtime-workbench';

/** 这一面的工具 id / 老模型池能力 / 深链前缀 —— 三处常量,一处定义。 */
const TOOL_ID = 'create-video';
/*
 * 老面的池取 **t2v 投影**(从裸页搬来的判据,别改成默认值):0046 起 i2v / t2v
 * 两池分叉,kling-o1-flf / wan-2.6 / kling-2.1 库里只有 i2v 能力(decor 仍挡
 * t2v,待迁移决策),出现在文生视频的选择器里就是一个提交必失败的选项。
 * 13 款」的读数是虚拟列表数少了,已作废。
 */
const LEGACY_CAPABILITY: VideoPoolCapability = 'video.t2v';
const ROUTE_BASE = '/suite/create-video';

export interface CreateVideoEntryProps {
  locale: string;
  /** 深链里的那一段;裸路由不传(**不是**传空串)。 */
  requestedModel?: string;
  /** 已经过白名单的提示;裸值请先过 `modelNoticeFromSearchParams`。 */
  modelNotice?: RouteNoticeKind;
}

/**
 * 注入口。类型写窄(toolId 是字面量、受众来自解析器自己的类型),接错了在
 * 编译期就红 —— 这些接线在运行期是不会报错的那一类。
 */
export interface CreateVideoEntryDeps {
  gate: (toolId: RuntimeWorkbenchToolId) => Promise<{ enabled: boolean }>;
  loadLegacyModels: (capability: VideoPoolCapability) => Promise<VideoModel[]>;
  loadSnapshot: (
    toolId: RuntimeCatalogToolId
  ) => Promise<RuntimeCatalogSnapshot>;
  resolveRoute: typeof resolveRuntimeModelRoute;
  redirect: (args: { href: string; locale: string }) => never;
  notFound: () => never;
  pathnameFor: (args: { href: string; locale: string }) => string;
  logError: (message: string) => void;
  /** 这一版代码的 commit SHA(构建期注入,见 `defaultReleaseSha`)。 */
  releaseSha: () => string;
}

/**
 * 签入的那根接线:构建期注入的发布 SHA(next.config.mjs 的 `env`,值由
 * scripts/release/fingerprint.mjs 算出)。
 *
 * **在服务端读、当 prop 传下去**:外壳是 'use client' 的,它自己去读
 * `process.env` 只会得到「构建期有没有内联成功」这个运行期谜题。
 * 没注入时是字面量 `unknown` —— 一个诊断字段不许把页面弄崩。
 */
export const defaultReleaseSha = (): string =>
  process.env.LQWART_RELEASE_SHA ?? 'unknown';

/** 签入的真实接法。测试注入自己的一份,生产恒用这一份。 */
const DEFAULT_DEPS: CreateVideoEntryDeps = {
  gate: (toolId) =>
    traceRead('video.gate', () => getCurrentRuntimeWorkbenchGate(toolId)),
  loadLegacyModels: (capability) =>
    traceRead('video.catalog', () => fetchVideoModelCatalog(capability)),
  loadSnapshot: (toolId) =>
    traceRead('video.runtime-catalog', () =>
      fetchRuntimeCatalogSnapshot(toolId)
    ),
  resolveRoute: resolveRuntimeModelRoute,
  redirect,
  notFound,
  pathnameFor: getPathname,
  logError: (message) => console.error(message),
  releaseSha: defaultReleaseSha,
};

type VideoTool = NonNullable<ReturnType<typeof videoToolBySlug>>;

/**
 * 共享专用表单入口。裸路由不传 `activeSlug`(**不是**传 undefined:多一个
 * 键就是多一次「它到底是不是同一个面」的判断)。
 **/
async function renderLegacy(
  props: CreateVideoEntryProps,
  deps: CreateVideoEntryDeps,
  tool: VideoTool
): Promise<ReactNode> {
  const [models, startFrameModels] = await Promise.all([
    deps.loadLegacyModels(LEGACY_CAPABILITY),
    deps.loadLegacyModels('video.i2v'),
  ]);

  if (props.requestedModel === undefined) {
    return (
      <VideoWorkbench
        tool={tool}
        models={models}
        startFrameModels={startFrameModels}
      />
    );
  }

  const matched = findVideoModelBySegment(models, props.requestedModel);
  if (!matched) {
    // redirect 抛异常:catch 分支里调到这里时它会穿出 catch,符合纪律 ④。
    const target = VIDEO_ROUTE_ALIASES.t2v[props.requestedModel];
    if (target && models.some((entry) => entry.routeSlug === target)) {
      return deps.redirect({
        href: `${ROUTE_BASE}/${target}`,
        locale: props.locale,
      });
    }
    // 未知段 / 别名目标不在池里:落裸路由那一面;池空才 404。
    if (models.length === 0) return deps.notFound();
    return (
      <VideoWorkbench
        tool={tool}
        models={models}
        startFrameModels={startFrameModels}
      />
    );
  }

  return (
    <VideoWorkbench
      tool={tool}
      models={models}
      startFrameModels={startFrameModels}
      activeSlug={matched.slug}
    />
  );
}

/**
 * 页面用的那一个:**恰好一个形参**。
 *
 * 注入口曾经写成第二个默认参数,而那等于把「生产用签入的那份接法」押在
 * 「React Flight 调服务端组件时第二个实参恒为 undefined」上 —— 那不是契约里
 * 写下来的东西。哪天它传进来任何非 undefined 的值,这一面就会拿着一份不是
 * `DEFAULT_DEPS` 的依赖去渲染,而且**不报错**:表现是灰度闸、老池、快照三条
 * 接线里的某一条悄悄换了人。
 *
 * 所以对外是两个函数:页面调这个单参壳(恒用签入的接法),测试调下面那个
 * 双参件注入假件。函数的元数(`length === 1`)本身就是那条纪律的可测面。
 */
export async function CreateVideoEntry(
  props: CreateVideoEntryProps
): Promise<ReactNode> {
  return renderCreateVideoEntry(props, DEFAULT_DEPS);
}

/** 真正的分叉逻辑;依赖必须显式传(测试注入假件,生产由上面那层传真件)。 */
export async function renderCreateVideoEntry(
  props: CreateVideoEntryProps,
  deps: CreateVideoEntryDeps
): Promise<ReactNode> {
  const tool = videoToolBySlug(TOOL_ID);
  if (!tool) return deps.notFound();

  const gate = await deps.gate(TOOL_ID);
  if (!gate.enabled) {
    return renderLegacy(props, deps, tool);
  }

  /*
   * try 里**只有取数那一句**。加载器是「整体成功或整体失败」的(Task 9),所以
   * 这里拿到的要么是完整快照,要么是异常;而下面那些会抛 NEXT_REDIRECT /
   * NEXT_HTTP_ERROR_FALLBACK 的调用一个都不在这个范围里(见头注 ④)。
   */
  let snapshot: RuntimeCatalogSnapshot;
  try {
    snapshot = await deps.loadSnapshot(TOOL_ID);
  } catch (error) {
    // 摘要一行:栈会带内部路径与调用链,非 Error 抛出物一律不序列化
    // (那种东西里常常就是连接串)。
    deps.logError(
      `[create-video-entry] runtime snapshot unavailable: ${
        error instanceof Error ? error.message : 'unknown'
      }`
    );
    return renderLegacy(props, deps, tool);
  }

  const basePath = deps.pathnameFor({ href: ROUTE_BASE, locale: props.locale });
  const requestedModel = props.requestedModel;

  if (requestedModel === undefined) {
    /*
     * 裸路由不自己摆面,而是转到「默认预览模型」的深链:地址栏必须能说出当前
     * 是哪个模型(刷新/分享要回到同一面)。目标的每一个字符都取自快照 ——
     * 默认为 null,或默认指向快照里不存在的模型,都是 404 而不是猜一个。
     */
    const fallback = snapshot.defaultPreviewModelId;
    const model = fallback
      ? snapshot.models.find((candidate) => candidate.modelId === fallback)
      : undefined;
    if (!model) return deps.notFound();

    return deps.redirect({
      href: `${ROUTE_BASE}/${model.routeSlug}`,
      locale: props.locale,
    });
  }

  // 受众恒为 `shadow`:这一期这条路由只对名单内的人开。写死而不是按 flag 传 ——
  // 「公开受众」的语义(只认 selectable)要等公开档时显式放开。
  const resolution: RuntimeModelRouteResolution = deps.resolveRoute(
    snapshot,
    requestedModel,
    'shadow'
  );

  if (resolution.kind === 'not_found') return deps.notFound();

  if (resolution.kind === 'redirect') {
    // 目标 slug 来自快照(解析器保证),请求里那一段一个字符都不进 Location。
    return deps.redirect({
      href: `${ROUTE_BASE}/${resolution.routeSlug}?model_notice=${resolution.notice}`,
      locale: props.locale,
    });
  }

  /*
   * `key` 跟着模型走:外壳只在**挂载**时按 activeModelId 播一次表单种子
   * (use-definition-form),不换 key 的话换模型只会换标题,控件还留着上一个
   * 模型的取值范围。
   */
  return (
    <RuntimeWorkbench
      key={resolution.modelId}
      snapshot={snapshot}
      activeModelId={resolution.modelId}
      routeBasePath={basePath}
      notice={props.modelNotice}
      releaseSha={deps.releaseSha()}
      mode="shadow"
    />
  );
}

export default CreateVideoEntry;
