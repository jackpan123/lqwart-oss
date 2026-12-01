import { redirect } from '@/core/i18n/navigation';

/**
 * H-day 切流(2026-08-05):旧视频生成页退役(端点已 410),重定向到新工具面。
 * 旧页面实现见 git 历史。
 */
export default async function AiVideoGeneratorPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  redirect({ href: '/tools/frame-to-video', locale });
}
