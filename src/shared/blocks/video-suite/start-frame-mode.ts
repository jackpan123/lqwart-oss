import { videoToolBySlug } from './data';
import type { VideoField, VideoToolConfig } from './types';

/** The same executable i2v definition serves the dedicated tool and inline frame mode. */
export function inlineStartFrameTool(base: VideoToolConfig): VideoToolConfig {
  const animation = videoToolBySlug('animate-video');
  if (!animation) return base;
  const inline = (fields: VideoField[]): VideoField[] =>
    fields
      .filter((field) => field.kind !== 'modeTabs')
      .map((field): VideoField => {
        if (field.kind === 'frameSlots')
          return {
            ...field,
            title: 'Add reference',
            layout: 'reference',
            startLabel: 'Add start frame',
            endLabel: field.endLabel === null ? null : 'Add end frame',
          };
        if (field.kind === 'prompt')
          return {
            ...field,
            inset: true,
            compactTools: true,
          };
        return field;
      });
  return {
    ...base,
    capability: animation.capability,
    formTool: animation.slug,
    promptRequired: animation.promptRequired,
    fields: inline(animation.fields),
    fieldsByMode: undefined,
    fieldsByModel: Object.fromEntries(
      Object.entries(animation.fieldsByModel ?? {}).map(([slug, fields]) => [
        slug,
        inline(fields),
      ])
    ),
  };
}

/** Index state must follow semantic fields when their order changes between modes. */
export function remapVideoFieldState<T>(
  values: Record<string, T>,
  from: VideoField[],
  to: VideoField[]
): Record<string, T> {
  const identity = (field: VideoField): string =>
    field.kind +
    ':' +
    ('title' in field ? field.title : 'label' in field ? field.label : '');
  const result: Record<string, T> = {};
  for (const [key, value] of Object.entries(values)) {
    const [index, ...suffix] = key.split(':');
    const field = from[Number(index)];
    if (!field) continue;
    const next = to.findIndex(
      (candidate) => identity(candidate) === identity(field)
    );
    if (next >= 0) result[[next, ...suffix].join(':')] = value;
  }
  return result;
}
