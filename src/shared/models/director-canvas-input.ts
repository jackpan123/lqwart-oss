import type { CreationFormDef } from '@/config/tools/types';
import type {
  CanvasDocument,
  CanvasNode,
} from '@/shared/contracts/director-canvas';

import {
  resolveCanvasResource,
  type CanvasContext,
} from './director-canvas-context';
import { CanvasError } from './director-canvas-graph';

export function canvasInputUrls(value: unknown): string[] {
  const urls: string[] = [];
  function scan(v: unknown, key = '') {
    if (
      typeof v === 'string' &&
      /^https?:\/\//i.test(v) &&
      !/^(prompt|text|title|description)$/i.test(key)
    )
      urls.push(v);
    else if (Array.isArray(v)) for (const item of v) scan(item, key);
    else if (v && typeof v === 'object')
      for (const [k, item] of Object.entries(v)) scan(item, k);
  }
  scan(value);
  return [...new Set(urls)];
}

/** Inputs come from the persisted graph and shared creation form, never a client route. */
export function compileCanvasInput(
  document: CanvasDocument,
  node: Extract<CanvasNode, { type: 'asset' }>,
  form: CreationFormDef,
  context: CanvasContext,
  validate = true
): Record<string, unknown> {
  if (!node.data.form)
    throw new CanvasError('Choose a model and save its settings first');
  const input = structuredClone(node.data.form.values);
  const params =
    input.toolParams && typeof input.toolParams === 'object'
      ? (input.toolParams as Record<string, unknown>)
      : {};
  // Neither an asset draft nor user JSON can impersonate a shot or production step.
  for (const key of Object.keys(params))
    if (/^director|^production|^canvas/i.test(key)) delete params[key];
  input.toolParams = params;
  input.tool = form.tool;
  const shape =
    (form.inputSchema as unknown as { shape?: Record<string, unknown> })
      .shape ?? {};
  const links = document.edges.filter(
    (e) => e.mode === 'input' && e.target === node.id
  );
  const references: string[] = [];
  for (const edge of links) {
    const source = document.nodes.find((n) => n.id === edge.source)!;
    if (edge.targetHandle === 'prompt') {
      if (source.type !== 'text' || !shape.prompt)
        throw new CanvasError(
          'This form does not accept a text prompt connection'
        );
      input.prompt = source.data.text;
      continue;
    }
    if (source.type !== 'asset' || !source.ref)
      throw new CanvasError(
        'Select a completed source candidate before generating'
      );
    const resource = resolveCanvasResource(context, source.ref.resourceId);
    if (!resource.url || resource.status !== 'completed')
      throw new CanvasError('Connected media is not complete');
    if (edge.targetHandle === 'reference') references.push(resource.url);
    else {
      const kind =
        edge.targetHandle === 'start-frame'
          ? 'image'
          : edge.targetHandle === 'video-source'
            ? 'video'
            : 'audio';
      const slot = form.mediaInputs?.[kind];
      if (!slot)
        throw new CanvasError(
          `This form does not support ${edge.targetHandle}`
        );
      input[slot.field] = slot.array
        ? [
            resource.url,
            ...(Array.isArray(input[slot.field])
              ? (input[slot.field] as string[]).slice(1)
              : []),
          ]
        : resource.url;
    }
  }
  if (references.length) {
    if (!form.referenceImages || form.referenceImages.max < references.length)
      throw new CanvasError(
        'The selected model cannot accept this many image references'
      );
    input[form.referenceImages.field] = references;
    for (const alias of form.referenceImages.aliases ?? [])
      if (alias in input) input[alias] = [...references];
  }
  if (form.referenceImages) {
    const aliases = (form.referenceImages.aliases ?? []).flatMap((alias) =>
      Array.isArray(input[alias]) ? (input[alias] as string[]) : []
    );
    if (
      !Array.isArray(input[form.referenceImages.field]) ||
      !(input[form.referenceImages.field] as string[]).length
    ) {
      if (aliases.length)
        input[form.referenceImages.field] = [...new Set(aliases)];
    }
    const refs = input[form.referenceImages.field];
    if (aliases.some((url) => !Array.isArray(refs) || !refs.includes(url)))
      throw new CanvasError(
        'Reference aliases must identify media included in the actual model input'
      );
    if (Array.isArray(refs) && refs.length > form.referenceImages.max)
      throw new CanvasError('Too many image references for the selected model');
  }
  for (const slot of Object.values(form.mediaInputs ?? {})) {
    const values = input[slot.field];
    if (slot.array && Array.isArray(values) && values.length > (slot.max ?? 1))
      throw new CanvasError('Too many source inputs for the selected model');
  }
  const declared = new Set([
    form.referenceImages?.field,
    ...(form.referenceImages?.aliases ?? []),
    ...Object.values(form.mediaInputs ?? {}).map((slot) => slot.field),
  ]);
  for (const field of [
    'imageUrl',
    'imageUrls',
    'videoUrl',
    'audioUrl',
    'visualReferences',
    'videoReferences',
    'audioReferences',
  ]) {
    const value = input[field];
    if (
      (Array.isArray(value)
        ? value.length > 0
        : typeof value === 'string' && value.length > 0) &&
      !declared.has(field)
    )
      throw new CanvasError(
        `The selected form does not consume ${field}. Remove this input or choose a compatible model.`
      );
  }
  if (!validate) return input;
  for (const url of canvasInputUrls(input))
    if (!context.allowedUrls.has(url))
      throw new CanvasError(
        'An input media reference is not owned by this story. Import the media before generating.'
      );
  const parsed = form.inputSchema.safeParse(input);
  if (!parsed.success)
    throw new CanvasError(
      parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')
        .slice(0, 1200)
    );
  return parsed.data as Record<string, unknown>;
}

export function canvasFormPorts(form: CreationFormDef) {
  const ports: import('@/shared/contracts/director-canvas').CanvasEdge['targetHandle'][] =
    [];
  if (
    (form.inputSchema as unknown as { shape?: Record<string, unknown> }).shape
      ?.prompt
  )
    ports.push('prompt');
  if (form.referenceImages && form.referenceImages.max > 0)
    ports.push('reference');
  if (form.mediaInputs?.image) ports.push('start-frame');
  if (form.mediaInputs?.video) ports.push('video-source');
  if (form.mediaInputs?.audio) ports.push('audio-source');
  return ports;
}
