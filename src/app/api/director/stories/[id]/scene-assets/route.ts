import { validateSceneGlb } from '@/shared/contracts/director-scene-asset';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { readImageDimensions } from '@/shared/lib/image-dimensions';
import {
  CanvasError,
  getDirectorCanvas,
} from '@/shared/models/director-canvas';
import { getSignUser } from '@/shared/models/user';
import { getStorageService } from '@/shared/services/storage';

/** Scene-owned binary assets. No job, model invocation or credit operation. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', '请先登录');
  try {
    const { id } = await params;
    await getDirectorCanvas(user.id, id); // project ownership before reading/uploading bytes
    const form = await request.formData();
    const file = form.get('file');
    if (
      !(file instanceof File) ||
      file.size === 0 ||
      file.size > 25 * 1024 * 1024
    )
      return errorJson('validation', '文件大小须在 25 MB 以内');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let ext: string, contentType: string;
    if (file.type === 'model/gltf-binary') {
      if (!validateSceneGlb(bytes))
        return errorJson('validation', '请选择已打包完整的模型文件');
      ext = 'glb';
      contentType = 'model/gltf-binary';
    } else {
      const formats: Record<string, string> = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/webp': 'webp',
      };
      ext = formats[file.type];
      contentType = file.type;
      const dimensions = ext ? readImageDimensions(bytes) : null;
      if (!dimensions || dimensions.width > 16384 || dimensions.height > 8192)
        return errorJson(
          'validation',
          '请选择 PNG、JPEG 或 WebP 全景图，最大 16384×8192'
        );
    }
    const stored = await (
      await getStorageService()
    ).uploadFile({
      body: file,
      key: `director3d/${user.id}/${id}/${crypto.randomUUID()}.${ext}`,
      contentType,
      disposition: 'inline',
    });
    if (!stored.success || !stored.url)
      return errorJson('internal', '资源上传失败，请重试');
    return itemJson({ url: stored.url });
  } catch (error) {
    if (error instanceof CanvasError)
      return errorJson(error.code, error.message);
    return errorJson('internal', '资源上传失败，请重试');
  }
}
