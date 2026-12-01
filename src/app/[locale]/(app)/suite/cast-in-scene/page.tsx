import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { redirect } from '@/core/i18n/navigation';
import { loadWorldSuiteModels } from '@/shared/blocks/world-suite/load-models';
import { WorldCamClient } from '@/shared/blocks/world-suite/world-cam-client';

/*
 * 勘察坐实,与 3d-world-cam/page.tsx 头注同一批证据)—— 本页保留只为:
 *   1. 无参访问 → redirect 到 /suite/world?tool=take-photo(域页弹
 *      Choose a World,featureName "Cast in Scene",同页覆盖层开镜头);
 *   2. `?world={id}` 深链(角色库页的 Cast in Scene 按钮)直开工作台,
 *      cast 模式默认展开 Character library + autoTakeShots 直落拍摄态。
 * 不做静态生成 —— 理由同 3d-world-cam。
 */

export const metadata: Metadata = {
  title: 'Cast in Scene | lqwart',
  description:
    'Drop your characters into an explorable world and shoot consistent scenes with them.',
};

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ world?: string | string[] }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const worldId =
    typeof query.world === 'string' && query.world ? query.world : null;
  if (!worldId) {
    redirect({ href: '/suite/world?tool=take-photo', locale });
  }
  const models = await loadWorldSuiteModels();
  return <WorldCamClient mode="cast" models={models} autoTakeShots />;
}
