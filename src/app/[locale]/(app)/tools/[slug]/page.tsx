import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { redirect } from '@/core/i18n/navigation';
import { LEGACY_TOOL_REDIRECTS } from '@/shared/blocks/image-suite/routes';
import { toolBySlug } from '@/shared/blocks/tools/data';
import { ToolWorkbench } from '@/shared/blocks/tools/tool-workbench';

/*
 * 不做静态生成:(app)/layout.tsx 服务端读 cookies()(#110 侧栏折叠 SSR),
 * 整棵布局树只能动态渲染。此前的 generateStaticParams + revalidate 让本页
 * 按 SSG/ISR 语义渲染,运行时撞 cookies() 直接 500(digest:
 * DYNAMIC_SERVER_USAGE)——#114 拆掉了 /suite/* 十个页面的同款声明,
 * 本页是漏网的一页,/tools/* 整段生产 500(2026-08-13 验收现场实测)。
 * 非法 slug 仍由下方 notFound() 兜底。
 */

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const tool = toolBySlug(slug);
  if (!tool) {
    return {};
  }

  return {
    title: `${tool.label} | lqwart`,
    description: `Use ${tool.label} in lqwart — set up your inputs, pick a model, and generate in seconds.`,
  };
}

export default async function ToolPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  setRequestLocale(locale);

  const moved = LEGACY_TOOL_REDIRECTS[slug];
  if (moved) {
    redirect({ href: moved, locale });
  }

  const tool = toolBySlug(slug);
  if (!tool) {
    notFound();
  }

  return <ToolWorkbench tool={tool} />;
}
