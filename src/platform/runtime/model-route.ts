/**
 * 深链解析 —— `…/create-video/{slug}` 这一段落到哪个模型,或者转去哪。
 *
 * 纯函数,输入只有「一份服务端算好的快照 + 请求里的那一段 + 受众」。三条规则:
 *
 * 1. **受众决定可见性**:暗发布受众(`shadow`)看 `previewable`,公开受众
 *    (`public`)看 `selectable`。同一个模型可以「暗发布里能预览、公开受众点不
 *    了」——那正是 adapter-required 的形态:面板摆得出来,内核还不会受理。
 *    两条受众合成一条判据的话,公开页迟早会渲染出一个提交必被拒的模型。
 * 2. **重定向目标只从快照里取**。`requestedRouteSlug` 是用户可控输入,把它拼进
 *    回给浏览器的目标里就是开放重定向的入口。这里的目标恒等于「快照里那个默认
 *    模型自己的 routeSlug」,一个字符都不来自请求。
 * 3. **兜不住就 404,不猜**。默认为 null(该受众一个可用模型都没有)、默认指向
 *    快照里不存在的模型(名录与产物错版)、默认的 slug 恰好就是被请求的那一段
 *    (会自己转自己,浏览器上表现为重定向循环)—— 三种都回 not_found。
 *
 * 为什么 `retired` 的行还留在快照里:删掉它,老 URL 会直接 404;留着才能把老
 */
import type { RuntimeCatalogSnapshot } from '@/shared/contracts/runtime-catalog';

/** `shadow` = 暗发布队列里的人;`public` = 已公开的面。 */
export type RuntimeModelRouteAudience = 'shadow' | 'public';

export type RuntimeModelRouteResolution =
  | { kind: 'render'; modelId: string }
  | { kind: 'redirect'; routeSlug: string; notice: 'retired' | 'unavailable' }
  | { kind: 'not_found' };

const NOT_FOUND: RuntimeModelRouteResolution = { kind: 'not_found' };

/**
 * `?model_notice=` 的**白名单解析**。查询串是用户可控输入,而这个值最终会被
 * 渲染成一句面向用户的话 —— 原样透传等于开一个「让别人替我们说话」的入口
 * (伪造的客服文案、假故障说明)。
 *
 * 认不出来就回 `undefined`,连「未知提示」都不显示;数组形态(`?a=1&a=2`)
 * 一律不认 —— 参数被重复投毒时,取第一个还是取最后一个都只是在猜。
 */
export function modelNoticeFromSearchParams(
  value: string | string[] | undefined
): 'retired' | 'unavailable' | undefined {
  return value === 'retired' || value === 'unavailable' ? value : undefined;
}

export function resolveRuntimeModelRoute(
  snapshot: RuntimeCatalogSnapshot,
  requestedRouteSlug: string,
  audience: RuntimeModelRouteAudience
): RuntimeModelRouteResolution {
  /*
   * 严格相等,不 trim、不转小写、不去尾斜杠:任何归一化都等于让同一个模型有
   * 多条能进的 URL(SEO 上是重复内容,缓存上是多份键)。要多写法就在快照里多
   * 给一条 routeSlug,而不是在这里放宽。
   */
  const model = snapshot.models.find(
    (candidate) => candidate.routeSlug === requestedRouteSlug
  );
  if (!model) return NOT_FOUND;

  const eligible = audience === 'shadow' ? model.previewable : model.selectable;
  if (eligible) return { kind: 'render', modelId: model.modelId };

  /*
   * 默认由投影器挑,且它只在该受众可用的模型里挑(previewable / selectable)——
   * 所以这里不再复判一次可用性,只核对「它真在这份快照里」。复判会与投影器的
   * 挑法形成第二处判据,漂了就表现为「有默认却回 404」。
   */
  const defaultModelId =
    audience === 'shadow'
      ? snapshot.defaultPreviewModelId
      : snapshot.defaultModelId;
  if (defaultModelId === null) return NOT_FOUND;

  const fallback = snapshot.models.find(
    (candidate) => candidate.modelId === defaultModelId
  );
  if (!fallback) return NOT_FOUND;

  // 默认自己就是被请求的这一段(且刚判过它不可用)→ 转过去会再判一次再转。
  if (fallback.routeSlug === requestedRouteSlug) return NOT_FOUND;

  return {
    kind: 'redirect',
    routeSlug: fallback.routeSlug,
    notice: model.lifecycle === 'retired' ? 'retired' : 'unavailable',
  };
}
