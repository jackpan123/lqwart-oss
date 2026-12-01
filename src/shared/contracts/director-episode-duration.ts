import { z } from 'zod';

/** Series episodes are complete stories; source-video duration is a separate limit. */
export const DIRECTOR_EPISODE_SECONDS_MIN = 30;
export const DIRECTOR_EPISODE_SECONDS_MAX = 600;
export const DIRECTOR_EPISODE_SECONDS_DEFAULT = 300;
export const DirectorEpisodeSeconds = z
  .number()
  .int()
  .min(DIRECTOR_EPISODE_SECONDS_MIN)
  .max(DIRECTOR_EPISODE_SECONDS_MAX);
