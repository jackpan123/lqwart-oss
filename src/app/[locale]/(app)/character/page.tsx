import { redirect } from '@/core/i18n/navigation';

/**
 * 旧营销壳(CreationStudio)退役:character 域已有真汇总页
 * (/suite/character,与 image/video/audio 三域同构)。此路径 301 语义上
 * 仍是「Character 域入口」,老书签与站内旧链接一律送去新页。
 */
export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  redirect({ href: '/suite/character', locale });
}
