/** Shared caption wrapping for preview and the burned-in export. */
export function wrapDirectorCaption(
  text: string,
  width: number,
  fontSize: number
): string[] {
  const capacity = Math.max(1, (width * 0.9 - 8) / Math.max(1, fontSize));
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  return text.split(/\r?\n/).flatMap((paragraph) => {
    const lines: string[] = [];
    let line = '';
    let units = 0;
    for (const { segment } of segmenter.segment(paragraph)) {
      // Noto CJK full-width glyphs occupy one em; use conservative Latin widths.
      const weight = /^\s+$/.test(segment)
        ? 0.4
        : /^[MW@#%&]$/.test(segment)
          ? 1
          : /^[\x20-\x7e]$/.test(segment)
            ? 0.7
            : 1;
      if (line && units + weight > capacity) {
        lines.push(line.trimEnd());
        line = '';
        units = 0;
      }
      if (!line && /^\s+$/.test(segment)) continue;
      line += segment;
      units += weight;
    }
    lines.push(line.trimEnd());
    return lines;
  });
}
