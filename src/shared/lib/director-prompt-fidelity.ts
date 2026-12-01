/** Fail closed if a text assistant changes quoted dialogue or reference bindings. */
export function assertDirectorPromptFidelity(before: string, after: string) {
  const protectedParts = (text: string) => {
    const parts =
      text.match(
        /“[^”]*”|「[^」]*」|"[^"\n]*"|@(?:图|图片|image)\s*\d+|(?:图片|image)\s*\d+/gi
      ) ?? [];
    return parts.reduce((counts, part) => {
      counts.set(part, (counts.get(part) ?? 0) + 1);
      return counts;
    }, new Map<string, number>());
  };
  const original = protectedParts(before);
  const revised = protectedParts(after);
  if (
    original.size !== revised.size ||
    [...original].some(([part, count]) => revised.get(part) !== count)
  ) {
    throw new Error(
      'Prompt assistance changed quoted text or reference bindings.'
    );
  }
}

/** Protect asset names even when a translator would normally transliterate them. */
export function protectDirectorPromptTerms(prompt: string, terms: string[]) {
  const bindings: { token: string; term: string; count: number }[] = [];
  let text = prompt;
  const prefix = '__LQW_ASSET_';
  if (prompt.includes(prefix)) throw new Error('Reserved prompt marker.');
  for (const term of [...new Set(terms.filter(Boolean))].sort(
    (a, b) => b.length - a.length
  )) {
    const count = text.split(term).length - 1;
    if (!count) continue;
    const token = `${prefix}${bindings.length}__`;
    text = text.replaceAll(term, token);
    bindings.push({ token, term, count });
  }
  return {
    text,
    restore(result: string) {
      for (const { token, term, count } of bindings) {
        if (result.split(token).length - 1 !== count)
          throw new Error('Prompt assistance changed an asset name binding.');
        result = result.replaceAll(token, term);
      }
      if (result.includes(prefix))
        throw new Error(
          'Prompt assistance introduced an unknown asset binding.'
        );
      return result;
    },
  };
}
