import { describe, expect, it } from 'vitest';

import {
  AGENT_BRAIN_MODELS,
  AgentBrainModelId,
  agentBrainRatings,
  resolveAgentBrainModelId,
} from '@/shared/contracts/agent-chat';

describe('agent brain models', () => {
  it('maps retired ids onto the current model of their slot', () => {
    expect(resolveAgentBrainModelId('anthropic/claude-sonnet-5')).toBe(
      'anthropic/claude-sonnet-5.5'
    );
    expect(AgentBrainModelId.parse('openai/gpt-5.6-sol')).toBe(
      'openai/gpt-6.1-sol'
    );
  });

  it('keeps current ids and still rejects unknown ones', () => {
    for (const m of AGENT_BRAIN_MODELS) {
      expect(AgentBrainModelId.parse(m.id)).toBe(m.id);
    }
    expect(AgentBrainModelId.safeParse('openai/gpt-4o').success).toBe(false);
  });

  it('derives menu ratings from each model benchmark and price', () => {
    const rate = (id: string) =>
      agentBrainRatings(AGENT_BRAIN_MODELS.find((m) => m.id === id)!);
    expect(rate('anthropic/claude-opus-5.5')).toEqual({
      intelligence: 5,
      speed: 3,
      cost: 4,
    });
    expect(rate('anthropic/claude-haiku-5.5')).toEqual({
      intelligence: 2,
      speed: 5,
      cost: 1,
    });
    expect(rate('anthropic/claude-fable-5.1').cost).toBe(5);
    for (const m of AGENT_BRAIN_MODELS) {
      for (const v of Object.values(agentBrainRatings(m))) {
        expect(v).toBeGreaterThanOrEqual(1);
        expect(v).toBeLessThanOrEqual(5);
      }
    }
  });
});
