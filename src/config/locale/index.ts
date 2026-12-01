import { envConfigs } from '..';

/** Supported UI languages and their names as shown in the language menu. */
export const localeNames: Record<string, string> = {
  en: 'English',
  zh: '中文',
};

export const locales = Object.keys(localeNames);

export const defaultLocale = envConfigs.locale;

/** The default language has no URL prefix; others live under /<locale>. */
export const localePrefix = 'as-needed';

/** Language is chosen by URL (and LocaleDetector's suggestion), not by Accept-Language redirects. */
export const localeDetection = false;

export const localeMessagesRootPath = '@/config/locale/messages';

/**
 * next-intl 消息文件的**登记名单**(`src/core/i18n/request.ts` 只加载列在这里
 * 的文件)。加了 json 文件却忘了登记 = 该命名空间在生产整片回显 raw key
 * (`admin.providers.list.title` 这种),而 typecheck / 构建 / 部署全绿 ——
 * `admin/providers` 就这么漏过一次(ADR 0006 上线当天,管理端整页 raw key)。
 *
 * 这是「手工登记的 opt-in 白名单」家族的又一员(同族:middleware 缓存退出
 * 名单、ISR 禁令名单),它们的共同失败模式是新增段必漏且只在生产暴露。
 * `tests/config/locale-messages.test.ts` 钉住了「文件存在必已登记」与
 * 「两个语种同时存在」,新增文件忘登记会在本地测试就红。
 */
export const localeMessagesPaths = [
  'common',
  'landing',
  'settings/nav',
  'settings/profile',
  'settings/security',
  'settings/workspace',
  'settings/credits',
  'admin/nav',
  'admin/users',
  'admin/roles',
  'admin/permissions',
  'admin/credits',
  'admin/settings',
  'admin/providers',
  'admin/templates',
  'pages/home',
  'pages/director',
  'pages/director-studio',
  'pages/world',
  'pages/character',
  'pages/director-projects',
  'pages/characters-and-worlds',
  'pages/brand-kit',
  'pages/media',
  'pages/pricing',
  'pages/blog',
  'pages/updates',
];
