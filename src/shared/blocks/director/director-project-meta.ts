
const MINUTE = 60_000;
const TEN_MINUTES = 600_000;
const HOUR = 3_600_000;
const TWO_HOURS = 7_200_000;
const DAY = 86_400_000;
const TWO_DAYS = 172_800_000;

export interface DirectorProjectMeta {
  /** 恒为 "Edited" 打头的那一段(固定措辞时就是整句)。 */
  label: string;
  /** 需要 `data-notranslate` 保护的相对时间片段;固定措辞档为 null。 */
  relative: string | null;
}

/**
 * 'always' 保证出的是 "1 day ago" 而不是 "yesterday"(后者会和上面那条
 * 手写的 "Edited 1 day ago" 打架,同一档出两种文案)。
 */
function relativeTimeAgo(deltaMs: number, locale: string): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'always' });
  if (deltaMs < MINUTE) {
    return rtf.format(-Math.max(1, Math.floor(deltaMs / 1000)), 'second');
  }
  if (deltaMs < HOUR) {
    return rtf.format(-Math.max(1, Math.floor(deltaMs / MINUTE)), 'minute');
  }
  if (deltaMs < DAY) {
    return rtf.format(-Math.max(1, Math.floor(deltaMs / HOUR)), 'hour');
  }
  return rtf.format(-Math.max(1, Math.floor(deltaMs / DAY)), 'day');
}

export function directorProjectMeta(
  updatedAt: number,
  locale = 'en'
): DirectorProjectMeta {
  // 时钟回拨/服务端超前一点点时不要出 "in 3 seconds",夹到 0。
  const delta = Math.max(0, Date.now() - updatedAt);
  if (locale.toLowerCase().startsWith('zh')) {
    if (delta < MINUTE) return { label: '刚刚编辑', relative: null };
    return { label: `${relativeTimeAgo(delta, locale)}编辑`, relative: null };
  }
  if (delta < MINUTE) return { label: 'Edited just now', relative: null };
  if (delta < TEN_MINUTES) {
    return { label: 'Edited a few minutes ago', relative: null };
  }
  if (delta < HOUR) {
    return { label: 'Edited', relative: relativeTimeAgo(delta, locale) };
  }
  if (delta < DAY) {
    return {
      label:
        delta < TWO_HOURS ? 'Edited an hour ago' : 'Edited a few hours ago',
      relative: null,
    };
  }
  if (delta < TWO_DAYS) return { label: 'Edited 1 day ago', relative: null };
  return { label: 'Edited', relative: relativeTimeAgo(delta, locale) };
}

/** 需要一整串时(抽屉头部的 meta 行)用它,语义与上面同一份。 */
export function directorProjectMetaText(
  updatedAt: number,
  locale = 'en'
): string {
  const meta = directorProjectMeta(updatedAt, locale);
  return meta.relative ? `${meta.label} ${meta.relative}` : meta.label;
}

/**
 * 底部抽屉标题 / 删除确认弹框标题 / 编辑器项目切换器)—— 放这里让所有
 * 消费方只有一份真相。
 *
 * `<p …>Untitled</p>` 与它的 `<img alt="Untitled">`,2 处命中):是
 * `Untitled`,**不是** `Untitled Story`。顶栏那份同值,见
 * director-topbar-tokens.ts 的 `DIRECTOR_UNTITLED`。
 */
export const UNTITLED_PROJECT = 'Untitled';
