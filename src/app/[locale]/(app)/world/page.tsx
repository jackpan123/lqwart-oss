import { redirect } from '@/core/i18n/navigation';

/*
 * 旧 World mock studio(CreationStudio 壳)已被 /suite/world 真域页替代
 * (2026-08-19,与 4e5b6ab 用 /suite/character 换掉 character 死壳同一动作)。
 * 保留路由只为不破老链 —— 侧栏/书签里的 /world 一律 302 到新域页。
 *
 * ⚠️ 本页保留 revalidate:redirect 本身无状态,静态化是安全的,且 /world
 * 仍在 middleware 的 APP_SHELL_PREFIXES 名单里(删名单那条才是危险动作)。
 */
export const revalidate = 3600;

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  redirect({ href: '/suite/world', locale });
}
