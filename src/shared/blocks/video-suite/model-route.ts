/**
 * 视频工具 `[model]` 路由段 → 池里哪一条(LQW-150)。
 *
 * 匹配不到(含只差大小写的段)一律 200、落与裸路由同一个默认面,不做 HTTP
 * 跳转。别名跳转(ltx2-3 → ltx2-5)在各页自己查,先于这里的回落。
 *
 * 池为空时返回 undefined,由调用方 notFound()。
 *
 * 本文件不 import 任何 server-only 模块(纯函数,测试可直接调)。
 */

interface RoutableModel {
  routeSlug: string;
}

export function findVideoModelBySegment<T extends RoutableModel>(
  models: readonly T[],
  segment: string
): T | undefined {
  return models.find((entry) => entry.routeSlug === segment);
}

/** 裸路由的默认条:默认段在池里就用它,否则池首;池空为 undefined。 */
export function defaultVideoModel<T extends RoutableModel>(
  models: readonly T[],
  defaultRouteSlug: string
): T | undefined {
  return (
    models.find((entry) => entry.routeSlug === defaultRouteSlug) ?? models[0]
  );
}

/** 段对得上用那条,对不上落默认条(不含别名处理)。 */
export function resolveVideoModelSegment<T extends RoutableModel>(
  models: readonly T[],
  segment: string,
  defaultRouteSlug: string
): T | undefined {
  return (
    findVideoModelBySegment(models, segment) ??
    defaultVideoModel(models, defaultRouteSlug)
  );
}
