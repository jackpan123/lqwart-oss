/**
 * TaskBus 端口 + Cloud Tasks adapter(ADR 0005 W1-D,设计 spec §3.2/§8/§9-2)。
 *
 * 端口语义(spec §8:允许替换供应商,不允许变的是幂等键与状态机):
 * - task id 由 attemptId + dispatch_generation 确定性派生(dispatchTaskId);
 *   `job_attempt.task_name` 存的就是这个短 id,不存 projects/... 资源全名
 *   ——队列可搬迁、供应商可换(未来 QStash),派生函数才是契约。
 * - createTask 幂等:同名重复创建返回 'already_exists',调用方一律按已
 *   入队处理(spec §3.2:CreateTask 成功但 ENQUEUED 回写失败后,补偿
 *   重建撞 ALREADY_EXISTS 即此路径);抛错 = attempt 停留 PENDING 等
 *   补偿扫描重驱,受理事务已提交不回滚(受理与派发解耦,Push-R1 线)。
 * - taskExists 供补偿扫描在递增 generation 重驱前确认原 Task 已不存在
 *   (spec §10-5)。注意具名 task 执行/删除后名字有 tombstone 窗口短期
 *   不可复用——这正是重驱必须 bump generation 换新名字的原因。
 *
 * Cloud Tasks adapter 走 REST + fetch(r2.ts aws4fetch 同款轻依赖纪律,
 * 不引 gRPC SDK 拖累 min=0 冷启);认证用 Cloud Run metadata server 的
 * access token(仅 GCP 内可达;单测以 accessToken/fetchImpl 注入不碰网)。
 * 推送鉴权:task 携带 task-invoker 服务账号 的 OIDC token,executor 侧由
 * Cloud Run 平台层校验(docs/ops/gcp-cloud-run-setup.md §5/§6)。
 *
 * Push-R1 注入点:failCreate 钩子返回 true 时 createTask 直接抛错不发
 * 请求;W1-E 接线到 `kernel.dispatch_create_fail` 验证 flag(flags.ts)。
 * 四个 env(GCP_PROJECT_ID/CLOUD_TASKS_LOCATION/CLOUD_TASKS_QUEUE/
 * TASK_INVOKER_SA)由 W1-E 部署接线时注入,本模块不设默认值防哑配置。
 */

// 确定性 task 命名的定义随 W1-E 移入 kernel/ids.ts(受理事务在 attempt
// 行上写 task_name,kernel 不得反向依赖 services);此处 re-export 保持
// 既有 import 面不变。
export { dispatchTaskId, pollTaskId } from '@/platform/kernel/ids';

export interface TaskSpec {
  /** dispatchTaskId() 产物;同名创建幂等。 */
  taskId: string;
  /** 推送目标绝对 URL(executor /tasks/dispatch-attempt 等)。 */
  url: string;
  /** JSON 载荷:只传 jobId/attemptId 等引用,不传媒体或完整 prompt(手册 §7)。 */
  payload: Record<string, unknown>;
  /** 延迟投递时刻(epoch ms):provider poll 续查/resume 用;缺省立即投递。 */
  scheduleAtMs?: number;
  /**
   * 单次投递的最长等待秒数(Cloud Tasks dispatchDeadline,15..1800)。
   * 缺省走队列默认 **600s** —— 长内联车道(图像 stepRetry 预算 ~920s)必须
   * 显式给,否则队列会在第三次内联重试完成前掐断连接;断连后 gen2
   * --cpu-throttling 实例失去 CPU,重投递又撞在未释放的租约上。
   */
  dispatchDeadlineSeconds?: number;
}

export type EnqueueOutcome = 'created' | 'already_exists';

export interface TaskBus {
  /** 幂等创建;失败抛错(attempt 停留 PENDING,补偿扫描重驱)。 */
  createTask(spec: TaskSpec): Promise<EnqueueOutcome>;
  /** true = task 仍在队列;已执行/已删除/从未创建为 false。 */
  taskExists(taskId: string): Promise<boolean>;
}

export interface CloudTasksOptions {
  projectId: string;
  location: string;
  queue: string;
  /** oidcToken.serviceAccountEmail:executor 仅授此 SA run.invoker。 */
  invokerServiceAccount: string;
  /** OIDC audience;缺省 = 各 task 目标 URL 的 origin(Cloud Run 校验口径)。 */
  audience?: string;
  /** Push-R1 注入点:true → createTask 不发请求直接抛错。 */
  failCreate?: () => boolean | Promise<boolean>;
  fetchImpl?: typeof fetch;
  /** 缺省走 metadata server(仅 GCP 内可达);单测必须注入。 */
  accessToken?: () => Promise<string>;
}

const API_BASE = 'https://cloudtasks.googleapis.com/v2';
const METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

export function createCloudTasksBus(opts: CloudTasksOptions): TaskBus {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const accessToken = opts.accessToken ?? metadataAccessToken(fetchImpl);
  const parent = `projects/${opts.projectId}/locations/${opts.location}/queues/${opts.queue}`;

  async function call(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown
  ): Promise<Response> {
    return fetchImpl(`${API_BASE}/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await accessToken()}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  return {
    async createTask(spec) {
      if (await opts.failCreate?.()) {
        throw new Error(
          'taskbus: CreateTask failed by validation-flag injection (Push-R1)'
        );
      }
      const task: Record<string, unknown> = {
        name: `${parent}/tasks/${spec.taskId}`,
        httpRequest: {
          url: spec.url,
          httpMethod: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: Buffer.from(JSON.stringify(spec.payload), 'utf8').toString(
            'base64'
          ),
          oidcToken: {
            serviceAccountEmail: opts.invokerServiceAccount,
            audience: opts.audience ?? new URL(spec.url).origin,
          },
        },
      };
      if (spec.scheduleAtMs !== undefined) {
        task.scheduleTime = new Date(spec.scheduleAtMs).toISOString();
      }
      if (spec.dispatchDeadlineSeconds !== undefined) {
        // REST Duration 编码;API 允许 15s..1800s,越界在这里夹取而不是让
        // CreateTask 400(那会把 attempt 钉死在 PENDING 等补偿扫描)。
        const seconds = Math.min(
          1800,
          Math.max(15, Math.floor(spec.dispatchDeadlineSeconds))
        );
        task.dispatchDeadline = `${seconds}s`;
      }
      const response = await call('POST', `${parent}/tasks`, { task });
      if (response.ok) {
        // 消费 body,避免 undici 连接悬挂(r2.ts 同款)。
        await response.arrayBuffer().catch(() => undefined);
        return 'created';
      }
      const text = await response.text().catch(() => '');
      if (response.status === 409 && text.includes('ALREADY_EXISTS')) {
        return 'already_exists';
      }
      // 错误摘要截断入 last_dispatch_error,不含 secret(spec §3.2 表)。
      throw new Error(
        `taskbus: CreateTask ${spec.taskId} failed: ${response.status} ${text.slice(0, 200)}`
      );
    },
    async taskExists(taskId) {
      const response = await call('GET', `${parent}/tasks/${taskId}`);
      await response.arrayBuffer().catch(() => undefined);
      if (response.status === 404) return false;
      if (!response.ok) {
        throw new Error(`taskbus: GetTask ${taskId} failed: ${response.status}`);
      }
      return true;
    },
  };
}

const REQUIRED_ENV = [
  'GCP_PROJECT_ID',
  'CLOUD_TASKS_LOCATION',
  'CLOUD_TASKS_QUEUE',
  'TASK_INVOKER_SA',
] as const;

export function cloudTasksBusFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  overrides: Partial<CloudTasksOptions> = {}
): TaskBus {
  const missing = REQUIRED_ENV.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(
      `Cloud Tasks bus not configured: missing env ${missing.join(', ')} ` +
        '(W1-E deploy wiring; see services/shared/taskbus.ts header)'
    );
  }
  return createCloudTasksBus({
    projectId: env.GCP_PROJECT_ID!,
    location: env.CLOUD_TASKS_LOCATION!,
    queue: env.CLOUD_TASKS_QUEUE!,
    invokerServiceAccount: env.TASK_INVOKER_SA!,
    ...overrides,
  });
}

/**
 * metadata server access token,提前 60s 刷新;跨请求缓存在闭包里
 * (Cloud Run 实例内复用,缩零后随实例一起消失,无需持久化)。
 */
function metadataAccessToken(fetchImpl: typeof fetch): () => Promise<string> {
  let cached: { token: string; refreshAfterMs: number } | null = null;
  return async () => {
    if (cached && Date.now() < cached.refreshAfterMs) return cached.token;
    const response = await fetchImpl(METADATA_TOKEN_URL, {
      headers: { 'Metadata-Flavor': 'Google' },
    });
    if (!response.ok) {
      throw new Error(
        `taskbus: metadata access token fetch failed: ${response.status}`
      );
    }
    const body = (await response.json()) as {
      access_token: string;
      expires_in: number;
    };
    cached = {
      token: body.access_token,
      refreshAfterMs: Date.now() + (body.expires_in - 60) * 1000,
    };
    return cached.token;
  };
}
