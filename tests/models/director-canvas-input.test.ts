import { expect, it } from 'vitest';
import { z } from 'zod';

import { buildAudioToolForms } from '@/config/tools/audio-forms';
import { buildImageCreationForms } from '@/config/tools/image-forms';
import type { CreationFormDef } from '@/config/tools/types';
import { buildVideoCreationForms } from '@/config/tools/video-forms';
import type { ImageModel } from '@/shared/blocks/image-suite/types';
import type {
  CanvasDocument,
  CanvasNode,
} from '@/shared/contracts/director-canvas';
import type { CanvasContext } from '@/shared/models/director-canvas-context';
import {
  canvasFormPorts,
  compileCanvasInput,
} from '@/shared/models/director-canvas-input';
import type { VideoModel } from '@/shared/models/video-catalog';

const source = {
  id: 'source',
  type: 'asset',
  inputRevision: 1,
  position: { x: 0, y: 0 },
  ref: { resourceId: 'asset:image' },
  data: { mediaKind: 'image' },
} as const;
function fixture(form: CreationFormDef) {
  const node: Extract<CanvasNode, { type: 'asset' }> = {
    id: 'target',
    type: 'asset',
    inputRevision: 1,
    position: { x: 400, y: 0 },
    ref: null,
    data: {
      mediaKind: 'video',
      form: {
        formId: form.formId,
        values: {
          prompt: 'slow push in',
          imageUrls: [
            'https://media.test/old.png',
            'https://media.test/end.png',
          ],
          duration: 5,
        },
      },
    },
  };
  const document: CanvasDocument = {
    schemaVersion: 1,
    nodes: [source, node],
    edges: [
      {
        id: 'start',
        source: 'source',
        target: 'target',
        sourceHandle: 'image',
        targetHandle: 'start-frame',
        mode: 'input',
      },
    ],
    groups: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
  const context = {
    resources: [
      {
        id: 'asset:image',
        kind: 'image',
        status: 'completed',
        url: 'https://media.test/source.png',
      },
    ],
    allowedUrls: new Set([
      'https://media.test/source.png',
      'https://media.test/end.png',
    ]),
  } as unknown as CanvasContext;
  return { node, document, context };
}
const video = {
  slug: 'fixture',
  name: 'Fixture',
  credits: 54,
  unit: 'second',
  routeSlug: 'fixture',
  tagline: '',
  durations: [5],
  resolutions: ['720p'],
  audio: false,
  order: 1,
  endFrame: true,
} as VideoModel;

it('uses the actual shared form source declaration and preserves a supported end frame', () => {
  const form = buildVideoCreationForms([video], [video])[0];
  const { node, document, context } = fixture(form);
  expect(canvasFormPorts(form)).toContain('start-frame');
  const input = compileCanvasInput(document, node, form, context);
  expect(input.imageUrls).toEqual([
    'https://media.test/source.png',
    'https://media.test/end.png',
  ]);
  expect(form.resolve(input).input).toMatchObject({
    imageUrl: 'https://media.test/source.png',
    endImageUrl: 'https://media.test/end.png',
  });
  const noEnd = buildVideoCreationForms([{ ...video, endFrame: false }], [])[0];
  expect(() => compileCanvasInput(document, node, noEnd, context)).toThrow(
    'Too many source'
  );
});

it('does not advertise unused generic schema fields as active source ports', () => {
  const forms = buildAudioToolForms(
    new Map([
      ['audio.tts', { slug: 'tts', name: 'TTS', credits: 89, unit: 'job' }],
      [
        'audio.voice_change',
        { slug: 'change', name: 'Change', credits: 1, unit: 'second' },
      ],
    ])
  );
  const tts = forms.find((form) => form.tool === 'create-voice-over')!;
  expect(canvasFormPorts(tts)).not.toContain('audio-source');
  const unused: CreationFormDef = {
    ...tts,
    inputSchema: z.looseObject({
      prompt: z.string(),
      audioUrl: z.string().optional(),
    }),
  };
  const { document, node, context } = fixture(unused);
  node.data.form!.values = {
    prompt: 'Hello',
    audioUrl: 'https://media.test/source.png',
  };
  document.edges = [];
  expect(() => compileCanvasInput(document, node, unused, context)).toThrow(
    'does not consume audioUrl'
  );
});

it('rejects source connections that a valid form cannot consume instead of dropping them', () => {
  const form = buildVideoCreationForms([], [video])[0];
  const { document, node, context } = fixture(form);
  expect(() => compileCanvasInput(document, node, form, context)).toThrow(
    'does not support start-frame'
  );
});

it('accepts the shared image panel dual-reference payload and keeps graph previews synchronized', () => {
  const model = {
    slug: 'image-fixture',
    name: 'Image fixture',
    routeSlug: 'image-fixture',
    tagline: '',
    description: '',
    provider: 'fal',
    vendorFilter: 'fal',
    badges: [],
    featureTags: [],
    refImagesMax: 4,
    refImageMaxMb: 20,
    credits: 54,
    ratios: ['16:9'],
    i2i: true,
  } as ImageModel;
  const form = buildImageCreationForms([model], []).find(
    (f) => f.formId === 'create-image:image-fixture'
  )!;
  const { document, node, context } = fixture(form);
  node.data.mediaKind = 'image';
  node.data.form!.values = {
    tool: 'create-image',
    prompt: 'A character reference',
    visualReferences: ['https://media.test/source.png'],
    imageUrls: ['https://media.test/source.png'],
    imageCount: 1,
    aspectRatio: '16:9',
  };
  document.edges = [];
  expect(compileCanvasInput(document, node, form, context)).toMatchObject({
    visualReferences: ['https://media.test/source.png'],
    imageUrls: ['https://media.test/source.png'],
  });
  node.data.form!.values.visualReferences = [];
  node.data.form!.values.imageUrls = [];
  document.edges = [
    {
      id: 'reference',
      source: 'source',
      target: 'target',
      sourceHandle: 'image',
      targetHandle: 'reference',
      mode: 'input',
    },
  ];
  const preview = compileCanvasInput(document, node, form, context, false);
  const execution = compileCanvasInput(document, node, form, context);
  expect(preview.visualReferences).toEqual(['https://media.test/source.png']);
  expect(preview.imageUrls).toEqual(preview.visualReferences);
  expect(execution).toEqual(preview);
  expect(form.resolve(execution).input).toMatchObject({
    imageUrls: ['https://media.test/source.png'],
  });
});
