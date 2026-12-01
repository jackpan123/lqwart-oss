/**
 * 阅读时长估算。
 *
 * 本地 MDX 文章:fumadocs-mdx 默认导出 `structuredData`(标题 + 段落纯文本),
 * 拿它数字;库表文章:直接数 markdown 正文。英文按 200 词/分,中文按 400 字/分,
 * 最少 1 分钟。frontmatter 显式给了 `read_minutes` 时以它为准(编辑可覆盖)。
 */
type StructuredData = {
  headings?: { content?: string }[];
  contents?: { content?: string }[];
};

export function readMinutesFromText(text: string, locale?: string): number {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 1;
  if (locale === 'zh') {
    const chars = cleaned.replace(/\s/g, '').length;
    return Math.max(1, Math.round(chars / 400));
  }
  const words = cleaned.split(' ').filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

export function readMinutesFromStructuredData(
  data: unknown,
  locale?: string
): number | undefined {
  const sd = data as StructuredData | undefined;
  if (!sd || (!sd.headings && !sd.contents)) return undefined;
  const text = [
    ...(sd.headings ?? []).map((h) => h.content ?? ''),
    ...(sd.contents ?? []).map((c) => c.content ?? ''),
  ].join(' ');
  return readMinutesFromText(text, locale);
}

/** frontmatter / 库表字段 → 阅读分钟数;显式值优先,其次估算,兜底 1。 */
export function resolveReadMinutes({
  explicit,
  structuredData,
  text,
  locale,
}: {
  explicit?: unknown;
  structuredData?: unknown;
  text?: string;
  locale?: string;
}): number {
  const n = Number(explicit);
  if (Number.isFinite(n) && n >= 1) return Math.round(n);
  const fromSd = readMinutesFromStructuredData(structuredData, locale);
  if (fromSd) return fromSd;
  if (text) return readMinutesFromText(text, locale);
  return 1;
}
