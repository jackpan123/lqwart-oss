/**
 * 为什么必须有:未登录用户填完表单点提交会被弹去登录框,登录跳回后
 * `?quickStart=` 时会回落读这份草稿把弹窗重新打开。
 *
 * File 对象存不进 storage,所以只存**已上传成功的 URL**;读写全程 try/catch
 * (隐私模式 / 禁站点数据时 sessionStorage 访问本身就会抛)。
 */
import {
  ScriptParseOutput,
  type ScriptParseOutput as ScriptParseOutputData,
} from '@/shared/contracts/director-script';

import type { CharacterPick, UploadedRef } from './quick-start-config';
import type { QuickStartSource } from './quick-start-source';

const KEY = 'lqwart:director:quick-start-draft';

export interface QuickStartDraft {
  configId: string;
  parsedScript?: ScriptParseOutputData | null;
  source?: QuickStartSource | null;
  variantId?: string | null;
  values?: Record<string, string>;
  uploads?: Record<string, UploadedRef[]>;
  characters?: Record<string, CharacterPick[]>;
}

export function saveQuickStartDraft(draft: QuickStartDraft): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(draft));
  } catch {
    /* 存不了就算了 —— 草稿是锦上添花,不该让弹窗崩掉。 */
  }
}

export function readQuickStartDraft(): QuickStartDraft | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as QuickStartDraft;
    if (typeof parsed?.configId !== 'string') return null;
    if (parsed.configId === 'micro-drama') {
      const values = Object.fromEntries(
        Object.entries(parsed.values ?? {}).filter(
          ([, value]) => typeof value === 'string'
        )
      );
      const characters = Object.fromEntries(
        Object.entries(parsed.characters ?? {})
          .filter(([, value]) => Array.isArray(value))
          .map(([key, value]) => [
            key,
            value.filter(
              (pick) =>
                pick &&
                typeof pick.id === 'string' &&
                typeof pick.label === 'string' &&
                (pick.kind === 'image' || pick.kind === 'description')
            ),
          ])
      );
      const reviewed = ScriptParseOutput.safeParse(parsed.parsedScript);
      return {
        ...parsed,
        values,
        characters,
        parsedScript: reviewed.success ? reviewed.data : null,
      };
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearQuickStartDraft(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* 同上。 */
  }
}
