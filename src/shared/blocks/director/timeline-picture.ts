import type { DirectorBoard, DirectorClip } from '@/shared/contracts/director';

export interface DirectorPlayablePicture {
  clip: DirectorClip;
  url: string;
  mediaType: 'video' | 'image';
}

/** Explicit resource inserts always use their own asset, even when linked to a shot. */
export function resolveDirectorPictureClip(
  board: DirectorBoard | null,
  clip: DirectorClip
): DirectorPlayablePicture | null {
  if (clip.kind === 'resource') {
    if (
      !clip.resourceUrl ||
      (clip.resourceType !== 'image' && clip.resourceType !== 'video')
    )
      return null;
    return { clip, url: clip.resourceUrl, mediaType: clip.resourceType };
  }
  if (clip.kind !== 'shot' || !clip.shotId || !board) return null;
  const shot = board.scenes
    .flatMap((scene) => scene.shots)
    .find((shot) => shot.id === clip.shotId);
  const version = shot?.versions.find(
    (version) => version.id === shot.activeVersionId
  );
  if (!version || (version.type !== 'image' && version.type !== 'video'))
    return null;
  return { clip, url: version.resourceUrl, mediaType: version.type };
}
