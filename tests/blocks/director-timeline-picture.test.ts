import { describe, expect, it } from 'vitest';

import { resolveDirectorPictureClip } from '@/shared/blocks/director/timeline-picture';
import type { DirectorBoard, DirectorClip } from '@/shared/contracts/director';

const board = {
  scenes: [
    {
      shots: [
        {
          id: 'shot',
          activeVersionId: 'v',
          versions: [
            {
              id: 'v',
              type: 'video',
              resourceUrl: 'https://media.example.com/active-version.mp4',
            },
          ],
        },
      ],
    },
  ],
} as unknown as DirectorBoard;
const resource = {
  kind: 'resource',
  shotId: 'shot',
  resourceUrl: 'https://media.example.com/actual-insert.png',
  resourceType: 'image',
} as DirectorClip;

describe('shared timeline and standalone picture resolver', () => {
  it.each(['image', 'video'] as const)(
    'uses the explicit %s resource instead of the linked shot version',
    (resourceType) => {
      const clip = { ...resource, resourceType };
      expect(resolveDirectorPictureClip(board, clip)).toEqual({
        clip,
        url: resource.resourceUrl,
        mediaType: resourceType,
      });
    }
  );
  it('resolves shot clips through the active version and refuses nonpicture resources', () => {
    expect(
      resolveDirectorPictureClip(board, { ...resource, kind: 'shot' })?.url
    ).toBe('https://media.example.com/active-version.mp4');
    expect(
      resolveDirectorPictureClip(board, { ...resource, resourceType: 'audio' })
    ).toBeNull();
    expect(
      resolveDirectorPictureClip(board, { ...resource, resourceUrl: null })
    ).toBeNull();
  });
});
