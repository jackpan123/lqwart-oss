import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { DirectorExampleShell } from '@/shared/blocks/director/director-example-shell';
import { DIRECTOR_EXAMPLES } from '@/shared/blocks/director/example-data';

/*
 * 不做静态生成 —— 与 suite/director/[storyId]/page.tsx 同一条理由:
 * (app)/layout.tsx 服务端读 cookies(),SSG/ISR 会在生产撞
 * DYNAMIC_SERVER_USAGE 500。/suite 前缀在 middleware 已整段 no-store。
 */

export const metadata: Metadata = {
  title: 'Director Example | lqwart',
  description: 'Explore a finished Director example project.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  setRequestLocale(locale);

  const seed = DIRECTOR_EXAMPLES[slug];
  if (!seed) notFound();

  return <DirectorExampleShell seed={seed} />;
}
