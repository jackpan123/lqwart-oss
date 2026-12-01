/** Search the executable catalogue without putting the whole pool in each LLM step. */
export function searchDirectorModels<T extends { slug: string; name: string }>(
  models: readonly T[],
  query: string,
  offset = 0
) {
  const normalize = (value: string) =>
    value
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '');
  const needle = normalize(query);
  const matches = models.filter(
    (model) =>
      !needle ||
      normalize(model.name).includes(needle) ||
      normalize(model.slug).includes(needle)
  );
  const pageSize = 8;
  return {
    items: matches.slice(offset, offset + pageSize),
    total: matches.length,
    nextOffset: offset + pageSize < matches.length ? offset + pageSize : null,
  };
}
