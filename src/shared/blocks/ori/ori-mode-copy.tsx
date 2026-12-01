'use client';

/**
 * Run-mode copy for Agent Ori (chat page and home hero).
 *
 * Switching Ori to auto mode asks for confirmation first: in auto mode the agent
 * places orders and spends credits without a confirmation card, so this is the
 * one place the user is told. Kept in a leaf module so the home page does not
 * import the TipTap composer just for these strings.
 */
import type { AgentComposerCopy } from '@/shared/blocks/agent-chat/types';

import { OriMascot } from './ori-mascot';

export const ORI_MODE_COPY: NonNullable<AgentComposerCopy['modes']> = {
  askShortTitle: 'Plan first',
  askTitle: 'Show me a plan first',
  askSubtitle: 'Ori proposes what it will make and waits for your OK',
  autoShortTitle: 'Go ahead',
  autoTitle: 'Go ahead and make it',
  autoSubtitle: 'Ori creates the result right away',
  autoConfirmDescription:
    'Ori will create what you ask for without stopping to confirm. Credits are charged as it works, and you can pause it at any time.',
  autoConfirmIcon: <OriMascot size={24} />,
  triggerVariant: 'pill',
};
