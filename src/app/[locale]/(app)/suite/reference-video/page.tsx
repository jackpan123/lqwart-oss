import { redirect } from '@/core/i18n/navigation';

/**
 * Reference Video 已关停(LQW-302,owner 2026-10-22):唯一模型 wan-ref2v 随
 * 阿里系下架;参考图生视频走 Create Video 的参考图通道。旧链接落到同组的
 * Edit Video,而不是 404。
 */
export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  redirect({ href: '/suite/modify-video', locale });
}
