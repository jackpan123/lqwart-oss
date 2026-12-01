import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { locales, localeMessagesPaths } from '@/config/locale';

const MESSAGES_ROOT = path.join(process.cwd(), 'src/config/locale/messages');

/** 递归列出某语种目录下全部 json 的「登记名」(去掉扩展名的相对路径)。 */
function messageFilesOf(locale: string): string[] {
  const root = path.join(MESSAGES_ROOT, locale);
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.json')) {
        out.push(path.relative(root, full).replace(/\.json$/, ''));
      }
    }
  };
  walk(root);
  return out.sort();
}

/**
 * `localeMessagesPaths` 是手工登记的 opt-in 白名单,`src/core/i18n/request.ts`
 * 只加载列在其中的文件。写了 json 却忘了登记,后果是该命名空间在**生产**整片
 * 回显 raw key(`admin.providers.list.title` 这种),而 typecheck、构建、部署
 * 全绿 —— 没有任何一层会说话。`admin/providers` 就这么漏过一次(ADR 0006
 * 管理端上线当天,整页 raw key)。
 *
 * 同族白名单还有 middleware 缓存退出名单、ISR 禁令名单,失败模式一致:
 * 新增段必漏、且只在生产暴露。这里把「必漏」变成「本地测试就红」。
 */
describe('locale messages 登记名单', () => {
  it('每个 messages 文件都已登记进 localeMessagesPaths', () => {
    const registered = new Set(localeMessagesPaths);
    const unregistered = messageFilesOf('en').filter((f) => !registered.has(f));
    expect(unregistered).toEqual([]);
  });

  /**
   * 只查语种间对称,不查「登记项必有文件」:白名单里躺着几条底座模板遗留的
   * 死登记(showcases / blog / updates / pricing,两个语种都无文件),
   * `loadMessages` 的 try/catch 让它们静默返回 `{}` —— 无害,清理是另一件事。
   * 真正要防的是「加了 en 忘了 zh」,那会让中文站单边回显 key。
   */
  it('消息文件在语种间对称 —— 只加一个语种会让另一语种回显 key', () => {
    const perLocale = locales.map(
      (l) => [l, new Set(messageFilesOf(l))] as const
    );
    const union = new Set(perLocale.flatMap(([, set]) => [...set]));
    const missing: string[] = [];
    for (const [locale, present] of perLocale) {
      for (const p of union) {
        if (!present.has(p)) missing.push(`${locale}/${p}.json`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('登记名单无重复项', () => {
    const dupes = localeMessagesPaths.filter(
      (p, i) => localeMessagesPaths.indexOf(p) !== i
    );
    expect(dupes).toEqual([]);
  });
});
