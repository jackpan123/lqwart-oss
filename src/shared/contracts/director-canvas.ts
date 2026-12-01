import { z } from 'zod';

import { DirectorScene3D } from './director-scene-3d';
import { DirectorShotSpec } from './director-shot-spec';

const id = z.string().min(1).max(120);
const position = z.object({ x: z.number().finite(), y: z.number().finite() });
const base = {
  id,
  position,
  width: z.number().min(80).max(2400).optional(),
  height: z.number().min(40).max(2400).optional(),
  groupId: id.optional(),
  /** Server assigned; layout and presentation changes never increment this. */
  inputRevision: z.number().int().nonnegative().default(0),
};
export const CanvasNode = z.discriminatedUnion('type', [
  z.object({
    ...base,
    type: z.literal('text'),
    data: z.object({
      title: z.string().max(300),
      text: z.string().max(20_000),
      format: z.enum(['note', 'script']),
    }),
  }),
  z.object({
    ...base,
    type: z.literal('entity'),
    ref: z.object({ entityId: id }),
  }),
  z.object({ ...base, type: z.literal('shot'), ref: z.object({ shotId: id }) }),
  z.object({
    ...base,
    type: z.literal('asset'),
    ref: z.object({ resourceId: id }).nullable(),
    data: z.object({
      mediaKind: z.enum(['image', 'video', 'audio']),
      title: z.string().max(300).optional(),
      form: z
        .object({
          formId: z.string().min(1).max(180),
          values: z.record(z.string(), z.unknown()),
        })
        .optional(),
    }),
  }),
  z.object({
    ...base,
    type: z.literal('timeline'),
    ref: z.object({ storyId: id }),
  }),
]);
export type CanvasNode = z.infer<typeof CanvasNode>;
export const CanvasSourceHandle = z.enum([
  'text',
  'image',
  'video',
  'audio',
  'entity',
]);
export const CanvasTargetHandle = z.enum([
  'prompt',
  'reference',
  'start-frame',
  'video-source',
  'audio-source',
  'character',
  'location',
  'prop',
  'continuity',
  'timeline-media',
  'timeline-bgm',
  'timeline-vo',
]);
export const CanvasEdge = z.object({
  id,
  source: id,
  target: id,
  sourceHandle: CanvasSourceHandle,
  targetHandle: CanvasTargetHandle,
  mode: z.enum(['input', 'projected']),
});
export type CanvasEdge = z.infer<typeof CanvasEdge>;
export const CanvasGroup = z.object({
  id,
  title: z.string().max(300),
  position,
  width: z.number().min(80).max(20_000),
  height: z.number().min(40).max(20_000),
});
export type CanvasGroup = z.infer<typeof CanvasGroup>;
const sketchPoint = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});
export const CanvasSketch = z.object({
  aspect: z.enum(['1:1', '16:9', '9:16']),
  description: z.string().max(5000),
  strokes: z
    .array(
      z.object({
        color: z.string().regex(/^#[0-9a-f]{6}$/i),
        width: z.number().min(1).max(40),
        erase: z.boolean(),
        points: z.array(sketchPoint).max(500),
      })
    )
    .max(200),
  references: z
    .array(
      z.object({
        entityId: id,
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        width: z.number().min(0.05).max(1),
      })
    )
    .max(12),
});
export type CanvasSketch = z.infer<typeof CanvasSketch>;
export const CanvasDocument = z.object({
  schemaVersion: z.literal(1),
  nodes: z.array(CanvasNode).max(500),
  edges: z.array(CanvasEdge).max(1200),
  groups: z.array(CanvasGroup).max(100),
  pipeline: z
    .object({
      positions: z
        .record(z.string().max(120), position)
        .refine((value) => Object.keys(value).length <= 520)
        .default({}),
      visibleNodeIds: z.array(id).max(500).default([]),
      sketch: CanvasSketch.optional(),
      scene3d: DirectorScene3D.optional(),
      groups: z
        .array(
          z.object({
            id,
            title: z.string().max(120),
            nodeIds: z.array(id).max(500),
            color: z.string().regex(/^#[0-9a-f]{6}$/i),
            collapsed: z.boolean(),
          })
        )
        .max(100)
        .optional(),
    })
    .optional(),
  viewport: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    zoom: z.number().min(0.05).max(4),
  }),
});
export type CanvasDocument = z.infer<typeof CanvasDocument>;
export const CanvasExecution = z.object({
  id,
  nodeId: id,
  inputRevision: z.number().int().positive(),
  requestKey: id,
  jobId: id.nullable(),
  state: z.string(),
  resourceIds: z.array(id),
  createdAt: z.number(),
  error: z.string().nullable(),
});
export type CanvasExecution = z.infer<typeof CanvasExecution>;
export const CanvasSnapshot = z.object({
  document: CanvasDocument,
  revision: z.number().int().nonnegative(),
  executions: z.array(CanvasExecution),
  inputs: z
    .record(
      z.string(),
      z.object({
        values: z.record(z.string(), z.unknown()),
        ports: z.array(CanvasTargetHandle),
        error: z.string().nullable(),
      })
    )
    .default({}),
});
export type CanvasSnapshot = z.infer<typeof CanvasSnapshot>;
export const CanvasSaveInput = z
  .object({
    expectedRevision: z.number().int().nonnegative(),
    document: CanvasDocument,
  })
  .strict();
export type CanvasSaveInput = z.infer<typeof CanvasSaveInput>;
export const CanvasExecuteInput = z
  .object({
    nodeId: id,
    expectedInputRevision: z.number().int().positive(),
    requestKey: id,
  })
  .strict();
export type CanvasExecuteInput = z.infer<typeof CanvasExecuteInput>;
export const CanvasExecuteResult = z.object({
  jobId: id,
  nodeId: id,
  inputRevision: z.number().int().positive(),
  state: z.string(),
});
export type CanvasExecuteResult = z.infer<typeof CanvasExecuteResult>;
export const CanvasCommand = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('import-input-assets'),
      urls: z.array(z.string().url()).min(1).max(24),
    })
    .strict(),
  z
    .object({
      action: z.literal('select-candidate'),
      expectedRevision: z.number().int().nonnegative(),
      nodeId: id,
      resourceId: id,
    })
    .strict(),
  z
    .object({
      action: z.literal('bind-shot-reference'),
      expectedRevision: z.number().int().nonnegative(),
      targetNodeId: id,
      sourceNodeId: id,
      baseShotSpecRevisionId: id.nullable(),
      spec: DirectorShotSpec,
    })
    .strict(),
  z
    .object({
      action: z.literal('add-to-timeline'),
      expectedRevision: z.number().int().nonnegative(),
      requestKey: id,
      sourceNodeId: id,
      track: z.enum(['video', 'bgm', 'vo']),
      startMs: z.number().int().nonnegative(),
      durationMs: z.number().int().positive().optional(),
    })
    .strict(),
]);
export type CanvasCommand = z.infer<typeof CanvasCommand>;
