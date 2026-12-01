import type { ImageModel } from '@/shared/blocks/image-suite/types';
import type { AnimateVideoModel } from '@/shared/blocks/image-suite/video-decor';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import type {
  DirectorBoard,
  DirectorStoryResource,
} from '@/shared/contracts/director';
import type { CanvasNode } from '@/shared/contracts/director-canvas';
import type { AudioToolModel } from '@/shared/models/audio-catalog';

export type StudioCatalog = {
  images: ImageModel[];
  videos: AnimateVideoModel[];
  startFrameVideos: AnimateVideoModel[];
  music: (AudioToolModel | null)[];
  voices: (AudioToolModel | null)[];
  soundEffect: AudioToolModel | null;
};
export const EMPTY_STUDIO_CATALOG: StudioCatalog = {
  images: [],
  videos: [],
  startFrameVideos: [],
  music: [],
  voices: [],
  soundEffect: null,
};
export type StudioView =
  | 'pipeline'
  | 'workflow'
  | 'assets'
  | 'shot'
  | 'scene'
  | 'timeline';
export type StudioProjection = {
  board: DirectorBoard | null;
  entities: CreativeEntity[];
  resources: DirectorStoryResource[];
};

export function studioNodeContent(node: CanvasNode, source: StudioProjection) {
  if (node.type === 'text')
    return {
      title: node.data.title || 'Text',
      text: node.data.text,
      kind: 'text' as const,
      url: null,
      thumbnail: null,
      availability: null,
    };
  if (node.type === 'entity') {
    const entity = source.entities.find(
      (item) => item.id === node.ref.entityId
    );
    return {
      title: entity?.name || 'Unavailable asset',
      text: entity?.description || '',
      kind: entity?.kind || 'character',
      url: entity?.thumbUrl ?? null,
      thumbnail: entity?.thumbUrl ?? null,
      availability: entity?.thumbUrl ? null : 'No reference image',
    };
  }
  if (node.type === 'shot') {
    const scene = source.board?.scenes.find((scene) =>
      scene.shots.some((item) => item.id === node.ref.shotId)
    );
    const shot = scene?.shots.find((item) => item.id === node.ref.shotId);
    const version = shot?.versions.find(
      (item) => item.id === shot.activeVersionId
    );
    const sceneIndex =
      source.board?.scenes.findIndex((item) => item.id === scene?.id) ?? -1;
    const shotIndex =
      scene?.shots.findIndex((item) => item.id === shot?.id) ?? -1;
    const number =
      sceneIndex >= 0 && shotIndex >= 0
        ? `${sceneIndex + 1}.${shotIndex + 1}`
        : null;
    const customTitle =
      shot?.title && !/^Shot\s+\d+(?:\.\d+)?$/i.test(shot.title.trim())
        ? shot.title
        : null;
    return {
      title: number
        ? `Shot ${number}${customTitle ? ` — ${customTitle}` : ''}`
        : 'Unavailable shot',
      text: scene?.description || '',
      kind: version?.type || 'shot',
      url: version?.resourceUrl ?? null,
      thumbnail: version?.type === 'image' ? version.resourceUrl : null,
      availability: version?.resourceUrl
        ? version.type === 'image'
          ? 'Starting frame'
          : 'Video'
        : 'Not generated',
    };
  }
  if (node.type === 'timeline')
    return {
      title: 'Timeline',
      text: 'Edit, preview and export',
      kind: 'timeline' as const,
      url: null,
      thumbnail: null,
      availability: null,
    };
  const resource = source.resources.find(
    (item) => item.id === node.ref?.resourceId
  );
  return {
    title:
      node.data.title ||
      resource?.title ||
      `${node.data.mediaKind[0].toUpperCase()}${node.data.mediaKind.slice(1)}`,
    text: resource?.prompt || String(node.data.form?.values.prompt || ''),
    kind: node.data.mediaKind,
    url: resource?.url ?? null,
    availability: resource?.url ? null : 'Draft · No media',
    thumbnail:
      resource?.thumbnailUrl ??
      (node.data.mediaKind === 'image' ? (resource?.url ?? null) : null),
  };
}
