/** Split only at source scene headings; never ask a model to rewrite the script. */
export function sourceScriptScenes(source: string): string[] {
  const text = source.trim();
  if (!text) return [];
  const starts = [
    ...text.matchAll(
      /【第[^】\n]{1,30}场[^】\n]*】|^(?:INT\.|EXT\.|INT\/EXT\.|场景\s*\d+|Scene\s+\d+)[^\n]*/gim
    ),
  ].map((match) => match.index!);
  if (!starts.length) return [text];
  // Keep a title/preamble attached to the first scene.
  starts[0] = 0;
  return starts
    .map((start, index) =>
      text.slice(start, starts[index + 1] ?? text.length).trim()
    )
    .filter(Boolean);
}
