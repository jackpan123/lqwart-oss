import { DEFAULT_CREATE_MODEL } from './data';
import type { ImageModel } from './types';

/**
 * /suite/create-image 裸进时补哪个模型段(纯函数,服务端壳页与单测共用)。
 *
 * 买得起默认段(nano-banana-2)就落默认段;买不起就落目录顺序里第一个
 * 「最便宜的」);余额未知(未登录 / 读余额失败)、非法,或一个都买不起时
 * 回默认段 —— 工作台照常渲染,提交时由内核回 insufficient_credits,前端
 * 已有同码的充值引导。
 *
 * 这一层让第一次点 Generate 就能出图,而不是先撞一面「积分不足」。
 */
export function pickCreateImageLandingModel(
  createModels: readonly ImageModel[],
  availableCredits: number | undefined
): string {
  if (
    typeof availableCredits !== 'number' ||
    !Number.isFinite(availableCredits) ||
    availableCredits < 0
  ) {
    return DEFAULT_CREATE_MODEL;
  }
  const fallback = createModels.find(
    (model) => model.routeSlug === DEFAULT_CREATE_MODEL
  );
  if (!fallback || fallback.credits <= availableCredits) {
    return DEFAULT_CREATE_MODEL;
  }
  // available=false 的挂牌模型没有注册表单,落上去提交必 400,不参与。
  const affordable = createModels.find(
    (model) => model.available !== false && model.credits <= availableCredits
  );
  return affordable?.routeSlug ?? DEFAULT_CREATE_MODEL;
}

/** cookie 值的形状闸:routeSlug 只由小写字母、数字、点、连字符组成,长度有上限。 */
const ROUTE_SLUG_SHAPE = /^[a-z0-9][a-z0-9.-]{0,63}$/;

/**
 * 记忆模型 cookie(lqwart_cim_model,值 = routeSlug)能不能直接当落点(LQW-257)。
 * 纯函数,服务端壳页与单测共用;返回可落的 routeSlug,不能落返回 null
 * (调用方回到 pickCreateImageLandingModel 的原规则)。
 *
 * 能落的条件:值形状合法、在目录里找得到、没有被挂牌下架(available=false
 * 没有注册表单,落上去提交必 400);已登录时还得买得起 —— 余额读不到或非法
 * 当「不能确认买得起」,不冒险落一个会撞积分不足的模型。未登录不校验余额
 * (与 pickCreateImageLandingModel 对未登录的处理一致:工作台照常渲染)。
 */
export function pickRememberedLandingModel(
  createModels: readonly ImageModel[],
  cookieValue: string | null | undefined,
  viewer: { signedIn: boolean; availableCredits?: number }
): string | null {
  if (typeof cookieValue !== 'string' || !ROUTE_SLUG_SHAPE.test(cookieValue)) {
    return null;
  }
  const remembered = createModels.find(
    (model) => model.routeSlug === cookieValue
  );
  if (!remembered || remembered.available === false) return null;
  if (viewer.signedIn) {
    const credits = viewer.availableCredits;
    if (
      typeof credits !== 'number' ||
      !Number.isFinite(credits) ||
      credits < remembered.credits
    ) {
      return null;
    }
  }
  return remembered.routeSlug;
}
