import { redirect } from '@/core/i18n/navigation';

/**
 * H-day 切流(2026-08-05):旧音乐生成页退役(端点已 410)。音频域工具尚未
 * 上架(W5+),暂回首页;届时改指对应工具 slug。旧页面实现见 git 历史。
 */
export default async function AiMusicGeneratorPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  redirect({ href: '/', locale });
}
