/**
 * ⚠️ SERVER-ONLY —— platform-api 平台客户端(轨A BFF → Cloud Run 内网面)。
 *
 * 本模块读取 `PLATFORM_RPC_SECRET` 并随请求发送 `x-platform-secret`,
 * **绝不可被客户端组件 / 浏览器 bundle 引用**。仓库未安装 `server-only`
 * 包(PR-0 依赖预置已确认;不为此新增依赖),以本注释 + 下方浏览器
 * 运行时护栏替代 `import 'server-only'` 的构建期硬门。
 *
 * 上游契约(services/platform-api/src/app.ts,W1 已验证):
 *   POST /rpc/jobs.accept → 202 accepted `{jobId,state,acceptMs,enqueued}` /
 *     200 duplicate / 402 / 409 / 422 / 503(outcome 语义见 AcceptJobResultSchema)
 *   GET  /rpc/jobs.get?id= → 200 JobBundle / 404
 *
 * env 未配置 → 抛错(fail-closed;路由层转 500 internal,绝不静默放行)。
 */
import { JobAssetsResult, JobBundle } from '@/shared/contracts/jobs';

// 浏览器护栏:被客户端 bundle 误引时 import 即抛,防 secret 泄露面成型。
if (typeof window !== 'undefined') {
  throw new Error(
    'platform-client is server-only and must never reach a browser bundle'
  );
}

/**
 * 上游单次调用超时。默认 10s —— 生产形态(Worker → Cloud Run,同为云内)
 * 下按 min=0 冷启动实测 P99 < 10s 定档(W1-G Push-R8),不改。
 *
 * 可经 env 覆盖:该默认值只对「BFF 与内核同处云内」成立。本机开发若连远端
 * 数据库(实测国内 → us-east-1 单次受理 12s),10s 必然 abort,表现为提交
 * 直接 500、重试才成功 —— 与代码缺陷难以区分。给一个出口,免得为环境差异
 * 去动生产基线。
 */
const UPSTREAM_TIMEOUT_MS =
  Number(process.env.PLATFORM_UPSTREAM_TIMEOUT_MS) || 10_000;

export interface SubmitJobParams {
  /** 记账主体类型,缺省 user(团队工作区第二期)。 */
  ownerType?: 'user' | 'organization';
  ownerId: string;
  createdByUserId: string;
  idempotencyKey: string;
  capability: string;
  canonicalModelId: string;
  input: unknown;
  /** ADR 0006:tool 级供应商覆盖的 tool slug,可选。 */
  tool?: string;
  /** job deadline 覆盖(毫秒),缺省内核 10 分钟。长任务面(world 3D)用。 */
  deadlineMs?: number;
}

/** 上游原样透传形态:status 归路由层映射,body 为已解析 JSON(不可解析=null)。 */
export interface UpstreamResponse {
  status: number;
  body: unknown;
}

/** env 就绪门:两值齐备才放行,任一缺失抛明确错误(fail-closed)。 */
function requirePlatformConfig(): { baseUrl: string; secret: string } {
  /* 执行器进程里 platform-api 的基址叫 PLATFORM_PUBLIC_URL(cloud run env);
     回合搬过去之后它也要经这条客户端下单,两个名字都认。 */
  const baseUrl =
    process.env.PLATFORM_API_URL || process.env.PLATFORM_PUBLIC_URL;
  const secret = process.env.PLATFORM_RPC_SECRET;
  if (!baseUrl || !secret) {
    throw new Error(
      'platform-client: PLATFORM_API_URL / PLATFORM_RPC_SECRET not configured'
    );
  }
  return { baseUrl: baseUrl.replace(/\/+$/, ''), secret };
}

/**
 * 提交作业(POST /rpc/jobs.accept)。不在此处解释 outcome ——
 * 状态码/响应体原样交给路由层按冻结映射表转 HTTP 信封。
 */
export async function submitJob(
  params: SubmitJobParams
): Promise<UpstreamResponse> {
  const { baseUrl, secret } = requirePlatformConfig();
  const res = await fetch(`${baseUrl}/rpc/jobs.accept`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-platform-secret': secret,
    },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    cache: 'no-store',
  });
  const body: unknown = await res.json().catch(() => null);
  return { status: res.status, body };
}

/**
 * 派发 Director 导出(POST /rpc/exports.dispatch,P6)。platform-api
 * 收到后建 Cloud Tasks 任务打 platform-render;true = 已入队。
 * 失败不抛(调用方把单标 failed,用户重试建新单)。
 */
export async function dispatchDirectorExport(
  exportId: string
): Promise<boolean> {
  try {
    const { baseUrl, secret } = requirePlatformConfig();
    const res = await fetch(`${baseUrl}/rpc/exports.dispatch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-platform-secret': secret,
      },
      body: JSON.stringify({ exportId }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: 'no-store',
    });
    return res.ok;
  } catch (err) {
    console.error('[platform-client] export dispatch failed', err);
    return false;
  }
}

/** Durable model review: reference-only task, independent of browser lifetime. */
export async function dispatchDirectorProductionReview(
  stepId: string,
  phase: 'primary' | 'secondary' | 'arbitration',
  dispatchEpoch = 0
): Promise<boolean> {
  try {
    const { baseUrl, secret } = requirePlatformConfig();
    const response = await fetch(`${baseUrl}/rpc/production-review.dispatch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-platform-secret': secret,
      },
      body: JSON.stringify({ stepId, phase, dispatchEpoch }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: 'no-store',
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** Free media preparation uses the same OIDC render queue as composition. */
export async function dispatchDirectorLipSyncInput(
  versionId: string,
  audioRequestKey?: string
): Promise<boolean> {
  try {
    const { baseUrl, secret } = requirePlatformConfig();
    const res = await fetch(`${baseUrl}/rpc/director-lipsync.dispatch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-platform-secret': secret,
      },
      body: JSON.stringify({
        versionId,
        ...(audioRequestKey ? { audioRequestKey } : {}),
      }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: 'no-store',
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Director agent 回合派发(POST /rpc/director-turn.dispatch,2026-09-06)。
 *
 * 回合本体搬到执行器上跑(Worker isolate 128MB 被单个回合撑爆的生产实锤,
 * 见 director-agent-turn.ts 头注)。这里只投递:platform-api 建 Cloud Tasks
 * 任务 → 执行器 `/tasks/director-turn` 跑完整回合。
 *
 * 三种结果:
 *   - 'dispatched'   已入队(含 already_exists)—— 路由返回 accepted,客户端追终点事件;
 *   - 'unavailable'  上游没这条路由 / 没配 OpenRouter 密钥 / 入队失败 / 网络错;
 *   - 'rejected'     上游明确 4xx(载荷不合法)。
 * 后两者由路由落 error 终态并放锁(2026-10-22 起回合只在执行器跑,没有
 * Worker 内联回退;每条消息都重新尝试派发,不缓存不可用态)。
 */
export interface DirectorTurnDispatchPayload {
  userId: string;
  storyId: string;
  sessionId: string;
  sessionLastSeq: number;
  agentModel: string;
  autoMode: unknown;
  productionSettings?: unknown;
  text: string;
  references?: unknown[];
  attachments?: unknown[];
  answersAskId?: string;
  uiBlock?: unknown;
  autoContinue?: boolean;
  resume?: { gateId: string; note: string };
  /** 用户界面的产品语言(en / zh);画布上给用户看的描述按它写。旧客户端不带。 */
  locale?: string;
  /** 路由已落库的 user_message 之后的 lastSeq(回合不再重复落)。 */
  preAppended: { lastSeq: number };
  /** 抢锁那一刻(执行器据此确认锁仍是自己的,并打心跳)。 */
  turnStartedAt: number;
}

export async function dispatchDirectorAgentTurn(
  payload: DirectorTurnDispatchPayload
): Promise<'dispatched' | 'unavailable' | 'rejected'> {
  let baseUrl: string;
  let secret: string;
  try {
    ({ baseUrl, secret } = requirePlatformConfig());
  } catch {
    return 'unavailable';
  }
  try {
    const res = await fetch(`${baseUrl}/rpc/director-turn.dispatch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-platform-secret': secret,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (res.ok) return 'dispatched';
    if (res.status === 400) {
      console.error(
        '[platform-client] director turn dispatch rejected',
        await res.text().catch(() => '')
      );
      return 'rejected';
    }
    /* 404 = 上游还没这条路由;503 = 执行器侧没配密钥 / 入队失败。 */
    console.warn(
      `[platform-client] director turn dispatch unavailable (${res.status})`
    );
    return 'unavailable';
  } catch (err) {
    console.warn('[platform-client] director turn dispatch failed', err);
    return 'unavailable';
  }
}

/**
 * 读作业束(GET /rpc/jobs.get?id=)。404 → null(含上游 secret 门的
 * fail-closed 404——两者对调用方等价为「取不到」,误配会在提交面以
 * 500 显性暴露)。响应体过 JobBundle.parse:上游改形状必先改契约。
 */
export async function getJobBundle(jobId: string): Promise<JobBundle | null> {
  const { baseUrl, secret } = requirePlatformConfig();
  const res = await fetch(
    `${baseUrl}/rpc/jobs.get?id=${encodeURIComponent(jobId)}`,
    {
      headers: { 'x-platform-secret': secret },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: 'no-store',
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(
      `platform-client: jobs.get failed upstream (${res.status})`
    );
  }
  return JobBundle.parse(await res.json());
}

/**
 * 取 job 产物的短时签名 URL(GET /rpc/assets.signed)。
 *
 * 503 = 上游 R2 未配置,与"这个 job 没有产物"是**两回事**,故抛错而非
 * 返回空数组 —— 空数组会让 UI 显示「生成完成但没有产物」,把配置故障
 * 伪装成正常结果。
 */
export async function getJobAssets(jobId: string): Promise<JobAssetsResult> {
  const { baseUrl, secret } = requirePlatformConfig();
  const res = await fetch(
    `${baseUrl}/rpc/assets.signed?jobId=${encodeURIComponent(jobId)}`,
    {
      headers: { 'x-platform-secret': secret },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: 'no-store',
    }
  );
  if (!res.ok) {
    throw new Error(
      `platform-client: assets.signed failed upstream (${res.status})`
    );
  }
  return JobAssetsResult.parse(await res.json());
}

// ---- 供应商状态探针(ADR 0006 §2.2) --------------------------------------

/** /rpc/providers.status 单供应商单凭据状态。**只含 env 名与布尔,永不含值。** */
export interface ProviderCredentialStatus {
  env: string;
  label: string;
  required: boolean;
  configured: boolean;
  aliases: string[];
}

export interface ProviderStatusEntry {
  slug: string;
  label: string;
  homepage?: string;
  docsUrl?: string;
  mediaTypes: string[];
  lanes: string[];
  credentials: ProviderCredentialStatus[];
  baseUrlEnv?: string;
  /** null = manifest 未声明 baseUrlEnv(适配器自带硬编码公网基址)。 */
  baseUrlConfigured: boolean | null;
  adapterRegistered: boolean;
  drift: string[];
}

export interface ProvidersStatus {
  providers: ProviderStatusEntry[];
  at: string;
}

/**
 * 供应商凭据/适配器状态(GET /rpc/providers.status)。密钥值永不出上游
 * 进程:响应里只有 env 变量名 + configured 布尔。管理端据此显示
 * 「缺 X_API_KEY,去 Secret Manager 补」。
 */
export async function getProvidersStatus(): Promise<ProvidersStatus> {
  const { baseUrl, secret } = requirePlatformConfig();
  const res = await fetch(`${baseUrl}/rpc/providers.status`, {
    headers: { 'x-platform-secret': secret },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(
      `platform-client: providers.status failed upstream (${res.status})`
    );
  }
  return (await res.json()) as ProvidersStatus;
}

/** One reference-only wake for a frozen whole-episode preparation. */
export async function dispatchEpisodePreparation(id: string): Promise<boolean> {
  try {
    const { baseUrl, secret } = requirePlatformConfig();
    const response = await fetch(
      `${baseUrl}/rpc/episode-preparation.dispatch`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-platform-secret': secret,
        },
        body: JSON.stringify({ id }),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        cache: 'no-store',
      }
    );
    return response.ok;
  } catch {
    return false;
  }
}
