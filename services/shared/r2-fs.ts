/**
 * 文件系统版 MediaStore(W2 轨E e2e 基建)——r2.ts 端口的本地实现:
 * stub 链路的 persist(lanes.ts put + reconciler head)在无 R2 凭据的
 * e2e/本地环境落到磁盘。仅当 env `MEDIA_STORE_MODE=fs` 时被 executor 的
 * index.ts 选用;生产不设该 env,零影响。
 *
 * - put:写 `<root>/<key>`(mkdir -p;覆盖写幂等,outputR2Key 决定键);
 * - head:文件存在即 true,不存在 false,其余 IO 错误抛出(接口约定:
 *   网络/权限类问题要暴露)。
 * - root 缺省 `data/e2e-media`(data/ 已 gitignore),env MEDIA_FS_ROOT
 *   可覆盖;key 拒绝绝对路径与 `..` 段,写入永不逃出 root。
 */
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { MediaStore } from './r2';

export function fsMediaStoreFromEnv(
  env: NodeJS.ProcessEnv = process.env
): MediaStore {
  return createFsMediaStore(env.MEDIA_FS_ROOT ?? 'data/e2e-media');
}

export function createFsMediaStore(rootDir: string): MediaStore {
  const root = path.resolve(rootDir);

  const filePathFor = (key: string): string => {
    const segments = key.split('/');
    if (
      path.isAbsolute(key) ||
      segments.some((seg) => seg === '' || seg === '.' || seg === '..')
    ) {
      throw new Error(`fs media store: unsafe key '${key}'`);
    }
    return path.join(root, ...segments);
  };

  return {
    async put(key, bytes, contentType) {
      void contentType; // 磁盘不存元数据;媒体行的 content_type 由 DB 记账
      const filePath = filePathFor(key);
      await mkdir(path.dirname(filePath), { recursive: true });
      const buffer =
        bytes instanceof ArrayBuffer
          ? Buffer.from(bytes)
          : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      await writeFile(filePath, buffer);
    },
    async head(key) {
      try {
        const info = await stat(filePathFor(key));
        return info.isFile();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }
    },
    async signedUrl(key, ttlSeconds) {
      // 磁盘无签名概念;返回 file:// 让 e2e 能定位产物。刻意**不**伪造一个
      // http URL —— 那会让"本地跑通了"掩盖生产读面没接通的事实。
      void ttlSeconds;
      filePathFor(key); // 复用键安全校验(越界键在此抛错,与 put/head 同门)
      return `file://${filePathFor(key)}`;
    },
  };
}
