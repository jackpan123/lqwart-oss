import { appendUploadFiles } from '@/shared/blocks/image-suite/upload-duration';
import type { AssetUploadResult } from '@/shared/contracts/asset-uploads';

import { canvasRequest } from './use-studio-canvas';

/** Register ownership before adding a file to the story's reference pool. */
export async function uploadStudioFile(
  storyId: string,
  file: File
): Promise<string> {
  const form = new FormData();
  await appendUploadFiles(form, [file]);
  const result = await canvasRequest<AssetUploadResult>('/api/assets/upload', {
    method: 'POST',
    body: form,
  });
  const asset = result.items[0];
  if (!asset)
    throw new Error(
      result.skipped[0]?.reason || 'The file could not be uploaded.'
    );
  await canvasRequest(`/api/director/stories/${storyId}/resources`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'import', assetIds: [asset.id] }),
  });
  window.dispatchEvent(new Event('director:resources-invalidated'));
  return asset.url;
}

/** URL fields only; prompt prose and provider identifiers are never imported. */
export function studioInputUrls(values: Record<string, unknown>): string[] {
  const result = new Set<string>();
  const visit = (value: unknown, key = '') => {
    if (
      typeof value === 'string' &&
      /^https:\/\//.test(value) &&
      /(url|image|video|audio|reference)/i.test(key)
    )
      result.add(value);
    else if (Array.isArray(value)) value.forEach((entry) => visit(entry, key));
    else if (value && typeof value === 'object')
      Object.entries(value).forEach(([childKey, entry]) =>
        visit(entry, childKey)
      );
  };
  visit(values);
  return [...result];
}
