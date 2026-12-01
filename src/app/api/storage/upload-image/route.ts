import { md5OfBlob } from '@/shared/lib/md5-stream';
import { respData, respErr } from '@/shared/lib/resp';
import { recordUploads } from '@/shared/models/asset-upload';
import { getUserInfo } from '@/shared/models/user';
import { getStorageService } from '@/shared/services/storage';

const MAX_BYTES = 20 * 1024 * 1024;

/** Raster formats only: SVG can carry scripts and is refused. */
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

type Uploaded = { url: string; key: string; filename: string; contentType: string; deduped: boolean };

/**
 * Stores images under their content hash (identical files share one object)
 * and returns public URLs. Used by forms, avatars and reference-image pickers.
 * With `history=1` the files also appear in the user's upload history.
 */
export async function POST(request: Request) {
  const user = await getUserInfo();
  if (!user) return respErr('no auth, please sign in');

  try {
    const form = await request.formData();
    const files = form.getAll('files').filter((entry): entry is File => entry instanceof File);
    if (files.length === 0) return respErr('No files provided');

    for (const file of files) {
      if (!EXTENSIONS[file.type]) return respErr(`${file.name} is not a supported image type`);
      if (file.size > MAX_BYTES) return respErr(`${file.name} is larger than 20 MB`);
    }

    const storage = await getStorageService();
    const uploaded: Uploaded[] = [];
    for (const file of files) {
      // Hash by streaming so large files are never held in memory twice.
      const key = `${await md5OfBlob(file)}.${EXTENSIONS[file.type]}`;
      const base = { key, filename: file.name, contentType: file.type };

      const existingUrl = (await storage.exists({ key })) ? storage.getPublicUrl({ key }) : '';
      if (existingUrl) {
        uploaded.push({ ...base, url: existingUrl, deduped: true });
        continue;
      }

      const result = await storage.uploadFile({ body: file, key, contentType: file.type, disposition: 'inline' });
      if (!result.success || !result.url) return respErr(result.error || 'Upload failed');
      uploaded.push({ ...base, url: result.url, key: result.key ?? key, deduped: false });
    }

    if (form.get('history') === '1') {
      // The files are already stored; a failed history write must not fail the upload.
      await recordUploads(
        user.id,
        uploaded.map((u) => ({ r2Key: u.key, url: u.url, contentType: u.contentType }))
      ).catch((error) => console.error('[upload-image] could not record upload history', error));
    }

    return respData({ urls: uploaded.map((u) => u.url), results: uploaded });
  } catch (error) {
    console.error('[upload-image]', error);
    return respErr('upload image failed');
  }
}
