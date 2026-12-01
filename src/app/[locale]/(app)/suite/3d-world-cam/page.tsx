import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { redirect } from '@/core/i18n/navigation';
import { loadWorldSuiteModels } from '@/shared/blocks/world-suite/load-models';
import { loadTemplateWorld } from '@/shared/blocks/world-suite/load-templates';
import { WorldCamClient } from '@/shared/blocks/world-suite/world-cam-client';

/*
 * getToolHref 指 /suite/world?tool=create-3d-world,选完世界同页覆盖层开镜头,
 * URL 全程停在 /suite/world)—— 本页保留只为两件事:
 *   1. 无参访问(目录卡 / 侧栏钉选 / 外链老收藏)→ redirect 到
 *      World」流向。href 不改指新参数是钉选纪律:pin key = href 尾段,
 *      改 href = 改 pin key(catalog.ts 头注),redirect 同样落到同一流。
 *   2. 深链保留直开工作台:`?world={id}`(角色库页的 3D World Cam 按钮)
 *      带 autoTakeShots 直落拍摄态;`?template={id}`(官方世界分享链)只读
 *      漫游,解不出(不存在 / 非 world / 已下架 / 无全景)→ 404。
 * 不做静态生成 —— 理由与 suite/world/page.tsx 头注相同,且本页读
 * useSearchParams,静态壳下深链会静默失效。
 */

export const metadata: Metadata = {
  title: '3D World Cam | lqwart',
  description:
    'Roam an explorable world with a virtual camera and take AI-enhanced shots from any angle.',
};

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ template?: string | string[]; world?: string | string[] }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  if (Array.isArray(query.template)) notFound();
  const templateId =
    typeof query.template === 'string' && query.template ? query.template : null;
  const worldId =
    typeof query.world === 'string' && query.world ? query.world : null;
  if (!templateId && !worldId) {
    redirect({ href: '/suite/world?tool=create-3d-world', locale });
  }
  const [models, templateWorld] = await Promise.all([
    loadWorldSuiteModels(),
    templateId ? loadTemplateWorld(templateId) : Promise.resolve(null),
  ]);
  if (templateId && !templateWorld) notFound();
  return (
    <WorldCamClient
      mode="cam"
      models={models}
      templateWorld={templateWorld}
      /* ?world= 深链是工具入口(角色库页按钮),直落拍摄态;?template= 是*/
      autoTakeShots={!templateId}
    />
  );
}
