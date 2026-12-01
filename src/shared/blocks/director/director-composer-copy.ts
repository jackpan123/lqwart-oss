/**
 * Director composer copy (empty / ready / pending states).
 *
 * `ready` is also the home hero placeholder when Director is selected
 * (home/home-composer.tsx), so both places always show the same sentence. It
 * lives in its own module so the home page does not pull the TipTap-based
 * composer into its client bundle just for a few strings.
 */
import type { AgentComposerCopy } from '@/shared/blocks/agent-chat/types';

export const DIRECTOR_COMPOSER_COPY: AgentComposerCopy = {
  loadFailed: 'The chat could not be loaded. Refresh the page to try again.',
  ready: 'Describe the film you want to make. Type @ to mention a shot.',
  pending: 'The Director agent is starting up. Try again in a moment.',
  ariaLabel: 'Message the Director',
};

/**
 * Run-mode copy for the Director landing hero. On the landing hero the trigger
 * shows the full mode title, so `short` and `title` carry the same value.
 */
export const DIRECTOR_HERO_MODE_COPY: NonNullable<AgentComposerCopy['modes']> =
  {
    askShortTitle: 'Step by step',
    askTitle: 'Step by step',
    askSubtitle: 'Review and approve each stage before it continues',
    autoShortTitle: 'All the way',
    autoTitle: 'All the way',
    autoSubtitle: 'Go from the brief to a finished video without stopping',
    autoConfirmDescription:
      'Credits are charged as each stage runs until the video is finished. You can pause from the chat at any time.',
  };
