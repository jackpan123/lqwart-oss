/** Prefer the cheapest provider for the selected cost-testing brains.
 * Routing never substitutes a different model or freezes a temporary discount.
 */
export function agentBrainChatSettings(modelId: string) {
  return modelId === 'minimax/minimax-m3.1-flash' ||
    modelId === 'openai/gpt-6.1-sol'
    ? { provider: { sort: 'price' as const } }
    : undefined;
}
