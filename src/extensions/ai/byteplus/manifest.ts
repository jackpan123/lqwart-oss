import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/**
 * BytePlus ModelArk / 火山方舟(国内变体)—— 2026-10-17 直采批次。
 *
 * 三条上游链(详见 videos.ts / images.ts 头注):
 *   - Seedream 图像(sync-image):POST {base}/images/generations,Bearer。
 *   - Seedance 视频(async):POST {base}/contents/generations/tasks,Bearer。
 *   - OmniHuman 口型 / vCube 超分(async):BytePlus Vision / VOD OpenAPI,
 *     AK/SK HMAC-SHA256 签名(sigv4.ts),与 ModelArk Bearer 是两套凭据。
 *
 * 凭据合成:apiKey 串 = `${BYTEPLUS_API_KEY}|${BYTEPLUS_ACCESS_KEY}|${BYTEPLUS_SECRET_KEY}`
 * (Modal composeApiKey 同款多 env 合成先例;videos.ts parseCompositeKey 拆回)。
 * BYTEPLUS_API_KEY 缺失 = 整体不可用(required);AK/SK 只服务 Vision/VOD 链,
 * 缺失时对应任务在适配器内按 terminal invalid 结算。
 *
 * 双部署面:`BYTEPLUS_BASE_URL` 指向国内火山方舟
 * (https://ark.cn-beijing.volces.com/api/v3)时,适配器自动把 Vision/VOD
 * 切到 *.volcengineapi.com 国内域名与 cn-north-1 签名区;默认走 BytePlus
 * 国际站(ark.ap-southeast.bytepluses.com / *.byteplusapi.com)。
 *
 * slug 说明:契约 §6.1 记载「BytePlus 海外沿用现有 seedream slug 还是新开
 * byteplus 需与 owner 确认」。本批按任务指派新开 `byteplus`;seedream/
 * (Bearer 图像面)与这里 images.ts 上游同 API,路由启用前二选一。
 */
export const byteplusManifest: ProviderManifest = {
  slug: 'byteplus',
  label: 'BytePlus ModelArk / 火山方舟',
  homepage: 'https://www.byteplus.com',
  docsUrl: 'https://docs.byteplus.com/en/docs/ModelArk/',
  mediaTypes: ['image', 'video'],
  lanes: ['sync-image', 'async'],
  credentials: [
    {
      env: 'BYTEPLUS_API_KEY',
      required: true,
      label: 'ModelArk API Key (Bearer)',
      aliases: ['ARK_API_KEY'],
    },
    {
      env: 'BYTEPLUS_ACCESS_KEY',
      required: false,
      label: 'BytePlus Access Key (Vision/VOD signing)',
    },
    {
      env: 'BYTEPLUS_SECRET_KEY',
      required: false,
      label: 'BytePlus Secret Key (Vision/VOD signing)',
    },
    {
      // 非密钥配置:vCube 链路需要预先建好的点播空间名。放在凭据清单里
      // 是为了管理端探针可见(缺失时 vcube create 按 invalid 终态结算)。
      env: 'BYTEPLUS_VOD_SPACE_NAME',
      required: false,
      label: 'VOD Space Name (vCube, config not secret)',
    },
  ],
  baseUrlEnv: 'BYTEPLUS_BASE_URL',
  composeApiKey: (values) => {
    const key = values.BYTEPLUS_API_KEY;
    if (!key) return undefined;
    return [
      key,
      values.BYTEPLUS_ACCESS_KEY ?? '',
      values.BYTEPLUS_SECRET_KEY ?? '',
    ].join('|');
  },
};
