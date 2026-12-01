import { isToolAvailable } from '@/config/tools/availability';

/** Keep the model's tool roster consistent with the live catalog and retirement policy. */
export function unavailableDirectorToolNames(catalog: {
  music: unknown;
}): string[] {
  return isToolAvailable('create-music') && catalog.music
    ? []
    : ['generate_music'];
}
