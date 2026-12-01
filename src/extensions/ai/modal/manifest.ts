import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/**
 * Modal ComfyUI —— 自建车道(按秒租 GPU,不是买硬件)。
 *
 * **刻意只声明 `async` 一种车道形态**:`usesAsyncMediaLane`(lanes.ts:143)的
 * 判据就是「在 asyncAdapters 里、不在 imageAdapters 里」,所以 Modal 的图像
 * 工作流也走异步线 —— GPU 冷启动(实测 sdxl 冷 169s)扛不住同步等待。改这里
 * 的 lanes 等于改车道形状,不要为了「看起来对称」而加 sync-image。
 *
 * 两处与别家不同:
 * - 双头凭据:proxy auth 是 Modal-Key/Modal-Secret,两 env 合成 `"id:secret"`
 *   单串走既有签名,适配器按首个 ':' 拆回(token id `wk-…` 不含冒号)。
 *   任一缺失 ⇒ undefined ⇒ `PROVIDER_KEY_MISSING` 结算退款。
 * - 基址是部署产物:app 域名由 `modal deploy` 输出,故走 `baseUrlEnv`;
 *   值支持 `{slug}` 占位符做 app-per-workflow 路由(见 modal/client.ts)。
 */
export const modalManifest: ProviderManifest = {
  slug: 'modal',
  label: 'Modal (self-hosted ComfyUI)',
  homepage: 'https://modal.com',
  docsUrl: 'https://modal.com/docs',
  mediaTypes: ['image'],
  lanes: ['async'],
  credentials: [
    { env: 'MODAL_KEY', required: true, label: 'Token ID' },
    { env: 'MODAL_SECRET', required: true, label: 'Token Secret' },
  ],
  baseUrlEnv: 'MODAL_BASE_URL',
  composeApiKey: (values) => {
    const key = values.MODAL_KEY;
    const secret = values.MODAL_SECRET;
    return key && secret ? `${key}:${secret}` : undefined;
  },
};
