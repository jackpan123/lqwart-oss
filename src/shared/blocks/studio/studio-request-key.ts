const memoryKeys = new Map<string, string>();

/** Keep ambiguous writes recoverable after a tab refresh without storing media or prompts. */
export function studioRequestKey(
  storyId: string,
  slot: string,
  fallback?: string
): string {
  const key = `lqwart:studio:${storyId}:request:${slot}`;
  try {
    const stored = sessionStorage.getItem(key);
    if (stored) return stored;
    const next = fallback ?? crypto.randomUUID();
    sessionStorage.setItem(key, next);
    return next;
  } catch {
    const next = memoryKeys.get(key) ?? fallback ?? crypto.randomUUID();
    memoryKeys.set(key, next);
    return next;
  }
}

export function clearStudioRequestKey(storyId: string, slot: string) {
  const key = `lqwart:studio:${storyId}:request:${slot}`;
  memoryKeys.delete(key);
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* Private storage can be unavailable. */
  }
}
