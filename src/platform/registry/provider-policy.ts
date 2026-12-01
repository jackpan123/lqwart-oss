/** Media supply policy, 2026-10-26: MiniMax, Kling and BytePlus only.
 * Text Agents and visual reasoning retain OpenRouter (owner, 2026-10-27).
 * Seedream and Seed Speech are BytePlus adapters, not additional suppliers.
 * Historical adapter code remains available for reconciliation; new work must
 * pass this policy even if an administrator accidentally re-enables a route.
 */
export const PRODUCT_PROVIDER_SLUGS = [
  'minimax',
  'kling',
  'byteplus',
  'seedream',
  'byteplus-speech',
] as const;

export function isProductProvider(slug: string): boolean {
  return (PRODUCT_PROVIDER_SLUGS as readonly string[]).includes(slug);
}

/** Stub performs no external inference and is reserved for kernel validation. */
export const EXECUTION_PROVIDER_SLUGS = [...PRODUCT_PROVIDER_SLUGS, 'stub'];
export function isExecutionProvider(slug: string): boolean {
  return isProductProvider(slug) || slug === 'stub';
}

/** These helpers currently have only a fal implementation. */
export const PROMPT_ASSISTANCE_AVAILABLE = false;
