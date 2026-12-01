import { z } from 'zod';

export const DirectorPersonalPresetInput = z.object({
  kind: z.enum(['skill', 'template']),
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(''),
  content: z.string().trim().min(1).max(20000),
});
export type DirectorPersonalPresetInput = z.infer<
  typeof DirectorPersonalPresetInput
>;
export type DirectorPersonalPreset = DirectorPersonalPresetInput & {
  id: string;
};
