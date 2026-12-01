import { cookies } from 'next/headers';
import { traceRead } from '@/platform/performance/response-timing';

import { redirect } from '@/core/i18n/navigation';
import { CREATE_IMAGE_MODEL_COOKIE } from '@/shared/blocks/image-suite/creation-memory';
import { DEFAULT_CREATE_MODEL } from '@/shared/blocks/image-suite/data';
import {
  pickCreateImageLandingModel,
  pickRememberedLandingModel,
} from '@/shared/blocks/image-suite/landing-model';
import { getCreditSummary } from '@/shared/models/credit';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';
import { getActiveOwner } from '@/shared/models/user';

/**
 * /suite/create-image/{model})。默认段=单选模型;multi 仍可经「Select
 * Multiple」进入。
 *
 * 2026-09-15:默认段按余额回落 —— 见面礼 40 分买不起 89 分的 nano-banana-2,
 * 新用户裸进第一次点 Generate 必撞「积分不足」。买不起默认段就落目录顺序里
 * 第一个买得起的模型;未登录 / 读余额失败照旧落默认段(pickCreateImageLandingModel)。
 *
 * 2026-09-30(LQW-257):先认记忆模型 cookie(lqwart_cim_model,工作台存模型
 * 记忆时同步写),合法就一跳落到记忆模型段。此前是「裸路由 → 默认段 → 工作台
 * 挂载后再 replaceState 改成记忆段」两步,整页水合时那一次改写早于 Next 的
 * history 补丁,路由器 canonicalUrl 仍是默认段,之后任何一次路由状态提交都把
 * 地址写回 nano-banana-2。没有 cookie 的老用户仍走客户端恢复(已修时序)。
 *
 * 读 cookies() + 余额,本页只能动态渲染:不加 generateStaticParams / revalidate。
 */
export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  // 默认段消费 data.ts 常量(单一真相源),与 variations/upscale 壳页同修。
  const model = await resolveLandingModel();
  redirect({ href: `/suite/create-image/${model}`, locale });
}

async function readRememberedCookie(): Promise<string | undefined> {
  try {
    return (await cookies()).get(CREATE_IMAGE_MODEL_COOKIE)?.value;
  } catch {
    return undefined;
  }
}

async function resolveLandingModel(): Promise<string> {
  try {
    const ownerPromise = traceRead('image.owner', () => getActiveOwner());
    const rememberedPromise = readRememberedCookie();
    // The registry is public: remembered visitors can load it while their
    // account is validated. New anonymous visitors still skip this query.
    const catalogPromise = rememberedPromise.then(async (remembered) => {
      if (!remembered && !(await ownerPromise)) return null;
      return traceRead('image.catalog', () => fetchImageModelCatalog());
    });
    // Private credits always follow the validated workspace owner.
    const summaryPromise = ownerPromise.then((owner) =>
      owner ? traceRead('image.credits', () => getCreditSummary(owner)) : null
    );
    // Observe every promise together, including failures during owner lookup.
    const [owner, remembered, catalog, summary] = await Promise.all([
      ownerPromise,
      rememberedPromise,
      catalogPromise,
      summaryPromise,
    ]);
    if (!catalog) return DEFAULT_CREATE_MODEL;
    const { createModels } = catalog;
    if (!owner) {
      return (
        pickRememberedLandingModel(createModels, remembered, {
          signedIn: false,
        }) ?? DEFAULT_CREATE_MODEL
      );
    }
    return (
      pickRememberedLandingModel(createModels, remembered, {
        signedIn: true,
        availableCredits: summary?.availableCredits,
      }) ?? pickCreateImageLandingModel(createModels, summary?.availableCredits)
    );
  } catch (err) {
    // 目录 / 余额任一读不到:落默认段,与引入前一致,不因为这层优化把壳页打红。
    console.error('[suite/create-image] landing model fallback', err);
    return DEFAULT_CREATE_MODEL;
  }
}
