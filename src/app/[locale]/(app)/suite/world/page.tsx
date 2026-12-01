import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { loadWorldSuiteModels } from '@/shared/blocks/world-suite/load-models';
import { loadWorldTemplates } from '@/shared/blocks/world-suite/load-templates';
import { WorldSuiteHome } from '@/shared/blocks/world-suite/world-suite-home';

/*
 * 服务端读 cookies()(#110 侧栏折叠 SSR),整棵布局树只能动态渲染;
 * generateStaticParams + revalidate 会让本页在生产按 SSG/ISR 渲染,运行时撞
 * cookies() 直接 500(DYNAMIC_SERVER_USAGE,本地 dev 看不出来)。
 *
 * 右栏 Templates(42 个官方世界 + create-pano intro)在这里服务端一次取全量
 * 随 SSR 传入(spec §4.1 world 不分页)。
 */

export const metadata: Metadata = {
  title: 'World | lqwart',
  description:
    'Create explorable 3D worlds from text or images, roam them with a virtual camera and shoot consistent scenes.',
};

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ resume?: string | string[]; tool?: string | string[] }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  // `?resume={id}`:角色库页没全景的世界草稿 → 开 Create World 弹窗接着建。
  const resumeId =
    typeof query.resume === 'string' && query.resume ? query.resume : null;
  /*
   * 目录卡就深链到这里)—— 客户端挂载即弹 Choose a World 并 replace 抹参数。
   */
  const toolParam = typeof query.tool === 'string' ? query.tool : null;
  const initialTool =
    toolParam === 'create-3d-world' || toolParam === 'take-photo'
      ? toolParam
      : null;
  const [models, { templates, intro }] = await Promise.all([
    loadWorldSuiteModels(),
    loadWorldTemplates(),
  ]);
  return (
    <WorldSuiteHome
      models={models}
      templates={templates}
      templatesIntro={intro}
      initialResumeId={resumeId}
      initialTool={initialTool}
    />
  );
}
