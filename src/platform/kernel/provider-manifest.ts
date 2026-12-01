/**
 * ProviderManifest —— 供应商的一等声明(ADR 0002 §2.4 适配器缝的配套件)。
 *
 * 在此之前,「一家供应商」只是一个裸 `provider_slug` 字符串:密钥定位散在
 * `apiKeyFor` 的 switch 里、基址定位散在 `baseUrlFor` 的 switch 里、能服务
 * 什么媒体类型只能从注册进哪个 adapter 名录反推。加一家要改 5~6 处,且没有
 * 任何地方能回答「这家配好了没有」——只能等用户真的点了生成、走到 executor
 * 的 pre-dispatch gate 才暴露(虽然 money-safe 会退款,但用户已经吃了一次
 * 失败)。
 *
 * manifest 把这些散点收成一份声明。它**放代码不放库**:描述的是「这个适配器
 * 需要什么」,与适配器代码同生命周期——没有适配器,光有一条 DB 记录也调不通。
 * 同理它**不含任何密钥值**,只含密钥的**环境变量名**;值永远只在
 * Secret Manager / Cloud Run env 里,读取发生在 executor 进程内。
 *
 * 与 registry 三表的分工:manifest 说「这家是谁、需要哪些 env」,
 * `model_provider_route` 说「哪个模型走哪家、优先级多少」。前者随代码发版,
 * 后者是可以在管理端改的数据。
 */

/** 与 `canonical_model.media_type` 的 CHECK 词表同源(schema.postgres.ts:1361)。 */
export type ProviderMediaType = 'image' | 'video' | 'audio' | 'world';

/** manifest 声明的一条凭据需求。**只记变量名,永不记值。** */
export interface ProviderCredentialSpec {
  /** 环境变量名,如 `FAL_API_KEY`。管理端显示这个名字用于排障。 */
  env: string;
  /** 缺失即视为该供应商不可用(派发前 `PROVIDER_KEY_MISSING`,释放预留)。 */
  required: boolean;
  /** 管理端展示用的人话标签,如 'API Key'。 */
  label: string;
  /**
   * 历史变量名,按序回落读取(`env` 无值时依次试)。存在的理由是同一把密钥
   * 在两个部署面曾叫两个名字(fal 在 Worker 侧是 `FAL_KEY`、Cloud Run 侧是
   * `FAL_API_KEY`)——收敛主名的同时不能让任一面在部署窗口里断供。
   * 管理端**只显示主名**,别名是纯过渡兜底。
   */
  aliases?: readonly string[];
}

/**
 * 车道形态。决定适配器注册进 `IMAGE_ADAPTERS` 还是 `ASYNC_ADAPTERS` ——
 * 而这正是 `usesAsyncMediaLane` 谓词的判据(lanes.ts:143):只注册异步形的
 * provider(如 Modal)连图像也走异步车道,因为 GPU 冷启动扛不住同步等待。
 */
export type ProviderLane = 'sync-image' | 'async';

export interface ProviderManifest {
  slug: string;
  /** 管理端与前端展示名。 */
  label: string;
  /** 能服务的媒体类型 —— 管理端筛选与上架期自查用。 */
  mediaTypes: readonly ProviderMediaType[];
  lanes: readonly ProviderLane[];
  /** 空数组 = 无需凭据(仅 stub 验证线)。 */
  credentials: readonly ProviderCredentialSpec[];
  /**
   * 部署产物型 provider 的基址环境变量名(Modal app 域名是部署输出,不是
   * 常量)。省略 = 适配器自带硬编码公网基址(fal / openrouter 那样)。
   */
  baseUrlEnv?: string;
  /**
   * 多变量合成单串 apiKey。Modal 的 proxy auth 是 Modal-Key/Modal-Secret
   * 双头,两 env 合成 `"id:secret"` 走既有单串签名,适配器按首个 ':' 拆回。
   * 省略时取 `credentials[0]` 的值。返回 undefined = 凭据不完整。
   */
  composeApiKey?: (
    values: Readonly<Record<string, string | undefined>>
  ) => string | undefined;
  homepage?: string;
  docsUrl?: string;
}

/** 空串与未设置在派发门(`!apiKey`)处等价,这里统一归一成 undefined。 */
const trimmed = (value: string | undefined): string | undefined =>
  value ? value : undefined;

/** 主名优先,依次回落到历史别名。 */
const readSpec = (
  spec: ProviderCredentialSpec,
  env: NodeJS.ProcessEnv
): string | undefined => {
  const primary = trimmed(env[spec.env]);
  if (primary) return primary;
  for (const alias of spec.aliases ?? []) {
    const value = trimmed(env[alias]);
    if (value) return value;
  }
  return undefined;
};

/** 键恒为**主名**,即使值实际来自某个别名 —— 合成函数只认主名。 */
const readEnv = (
  manifest: ProviderManifest,
  env: NodeJS.ProcessEnv
): Record<string, string | undefined> => {
  const values: Record<string, string | undefined> = {};
  for (const spec of manifest.credentials) {
    values[spec.env] = readSpec(spec, env);
  }
  return values;
};

/**
 * 密钥定位。缺失 ⇒ 派发前 `PROVIDER_KEY_MISSING` 结算退款,money-safe by
 * default(lanes.ts:386 的 pre-dispatch gate,不触供应商、不扣用户的钱)。
 */
export function resolveProviderApiKey(
  manifest: ProviderManifest,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  const values = readEnv(manifest, env);
  if (manifest.composeApiKey) return trimmed(manifest.composeApiKey(values));
  const primary = manifest.credentials[0];
  return primary ? values[primary.env] : undefined;
}

/**
 * 基址定位。undefined = 未配置,适配器按 terminal invalid 结算(不烧 GPU)。
 */
export function resolveProviderBaseUrl(
  manifest: ProviderManifest,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  return manifest.baseUrlEnv ? trimmed(env[manifest.baseUrlEnv]) : undefined;
}

/**
 * 缺失的必填凭据变量名。**只返回变量名,永不返回值** —— 管理端拿它显示
 * 「缺 REVE_API_KEY」,运维照着去 Secret Manager 补,全程不经过任何能回显
 * 密钥的通道。
 */
export function missingCredentialEnvs(
  manifest: ProviderManifest,
  env: NodeJS.ProcessEnv = process.env
): string[] {
  return manifest.credentials
    .filter((spec) => spec.required && !readSpec(spec, env))
    .map((spec) => spec.env);
}
