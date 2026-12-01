import { redirect } from '@/core/i18n/navigation';

/**
 * VFX 已关停(LQW-302,owner 2026-10-22):唯一模型 wan-vace 随阿里系下架。
 * 旧链接落到同组 tab 的 Replace Background,而不是 404。
 */
export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  redirect({ href: '/suite/replace-background', locale });
}
