/**
 * TaskBus 端口 + Cloud Tasks adapter 单测(ADR 0005 W1-D)。
 *
 * fetch 与 access token 全注入,不碰网络。断言口径对齐设计 spec §3.2:
 * task name 确定性派生、ALREADY_EXISTS 按已入队处理、CreateTask 失败
 * 抛错(attempt 停留 PENDING 交补偿扫描)、taskExists 供重驱前确认、
 * failCreate 注入点(Push-R1)在发请求之前生效。
 */
import { describe, expect, it } from 'vitest';

import {
  cloudTasksBusFromEnv,
  createCloudTasksBus,
  dispatchTaskId,
  type CloudTasksOptions,
  type TaskSpec,
} from '../../services/shared/taskbus';
import { fakeTaskBus } from './helpers';

const QUEUE_PATH =
  'projects/demo-project/locations/us-central1/queues/generation-dispatch';
const API = `https://cloudtasks.googleapis.com/v2/${QUEUE_PATH}`;
const ATTEMPT_ID = '9b2e1c4a-7f3d-4e5b-8a6c-0d1e2f3a4b5c';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** 手写 fetch 桩:记录 (url, init),按 handler 回应。 */
function fetchStub(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>
) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { impl, calls };
}

function makeBus(
  fetchImpl: typeof fetch,
  overrides: Partial<CloudTasksOptions> = {}
) {
  return createCloudTasksBus({
    projectId: 'demo-project',
    location: 'us-central1',
    queue: 'generation-dispatch',
    invokerServiceAccount: 'task-invoker@example-project.iam.gserviceaccount.com',
    fetchImpl,
    accessToken: async () => 'test-token',
    ...overrides,
  });
}

const spec = (over: Partial<TaskSpec> = {}): TaskSpec => ({
  taskId: dispatchTaskId(ATTEMPT_ID, 0),
  url: 'https://platform-executor-example.a.run.app/tasks/dispatch-attempt',
  payload: { jobId: 'job-1', attemptId: ATTEMPT_ID },
  ...over,
});

describe('dispatchTaskId (deterministic task name, spec §3.2)', () => {
  it('derives <attemptId>-g<generation>; bumping generation changes the name', () => {
    expect(dispatchTaskId(ATTEMPT_ID, 0)).toBe(`${ATTEMPT_ID}-g0`);
    expect(dispatchTaskId(ATTEMPT_ID, 3)).toBe(`${ATTEMPT_ID}-g3`);
    expect(dispatchTaskId(ATTEMPT_ID, 3)).not.toBe(
      dispatchTaskId(ATTEMPT_ID, 4)
    );
  });

  it('throws on invalid generation or charset instead of silently rewriting', () => {
    expect(() => dispatchTaskId(ATTEMPT_ID, -1)).toThrow(/non-negative/);
    expect(() => dispatchTaskId(ATTEMPT_ID, 1.5)).toThrow(/non-negative/);
    expect(() => dispatchTaskId('att:colon', 0)).toThrow(/not a valid/);
  });
});

describe('Cloud Tasks adapter: createTask', () => {
  it('POSTs a named task with base64 payload and invoker OIDC (audience = url origin)', async () => {
    const { impl, calls } = fetchStub(() => jsonResponse(200, {}));
    const bus = makeBus(impl);

    await expect(bus.createTask(spec())).resolves.toBe('created');

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${API}/tasks`);
    expect(calls[0].init?.method).toBe('POST');
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer test-token');

    const body = JSON.parse(String(calls[0].init?.body)) as {
      task: {
        name: string;
        scheduleTime?: string;
        httpRequest: {
          url: string;
          httpMethod: string;
          body: string;
          oidcToken: { serviceAccountEmail: string; audience: string };
        };
      };
    };
    expect(body.task.name).toBe(`${QUEUE_PATH}/tasks/${ATTEMPT_ID}-g0`);
    expect(body.task.scheduleTime).toBeUndefined();
    expect(body.task.httpRequest.httpMethod).toBe('POST');
    expect(body.task.httpRequest.url).toBe(spec().url);
    expect(body.task.httpRequest.oidcToken).toEqual({
      serviceAccountEmail: 'task-invoker@example-project.iam.gserviceaccount.com',
      audience: 'https://platform-executor-example.a.run.app',
    });
    const payload = JSON.parse(
      Buffer.from(body.task.httpRequest.body, 'base64').toString('utf8')
    );
    expect(payload).toEqual({ jobId: 'job-1', attemptId: ATTEMPT_ID });
  });

  it('scheduleAtMs becomes RFC3339 scheduleTime (poll follow-up / resume tasks)', async () => {
    const { impl, calls } = fetchStub(() => jsonResponse(200, {}));
    const at = Date.UTC(2026, 6, 29, 12, 0, 0);
    await makeBus(impl).createTask(spec({ scheduleAtMs: at }));
    const body = JSON.parse(String(calls[0].init?.body)) as {
      task: { scheduleTime?: string };
    };
    expect(body.task.scheduleTime).toBe(new Date(at).toISOString());
  });

  it('dispatchDeadlineSeconds becomes a Duration, clamped to the 15..1800 API range', async () => {
    // 缺省不带字段(沿用队列默认);带了要落 body,长内联车道(图像 ~920s
    // 重试预算)靠它盖过队列默认 600s 的掐断线。
    const { impl, calls } = fetchStub(() => jsonResponse(200, {}));
    const bus = makeBus(impl);
    await bus.createTask(spec());
    await bus.createTask(spec({ taskId: `${ATTEMPT_ID}-g1`, dispatchDeadlineSeconds: 1200 }));
    await bus.createTask(spec({ taskId: `${ATTEMPT_ID}-g2`, dispatchDeadlineSeconds: 9999 }));
    const bodyOf = (index: number) =>
      (
        JSON.parse(String(calls[index].init?.body)) as {
          task: { dispatchDeadline?: string };
        }
      ).task.dispatchDeadline;
    expect(bodyOf(0)).toBeUndefined();
    expect(bodyOf(1)).toBe('1200s');
    expect(bodyOf(2)).toBe('1800s');
  });

  it('409 ALREADY_EXISTS returns already_exists — rebuild counts as enqueued (spec §3.2)', async () => {
    const { impl } = fetchStub(() =>
      jsonResponse(409, {
        error: { code: 409, status: 'ALREADY_EXISTS', message: 'exists' },
      })
    );
    await expect(makeBus(impl).createTask(spec())).resolves.toBe(
      'already_exists'
    );
  });

  it('other failures throw with a trimmed summary (attempt stays PENDING for the scan)', async () => {
    const { impl } = fetchStub(() =>
      jsonResponse(500, { error: { message: 'boom' } })
    );
    await expect(makeBus(impl).createTask(spec())).rejects.toThrow(
      /CreateTask .* failed: 500/
    );
  });

  it('failCreate hook (Push-R1 injection) throws before any network call', async () => {
    const { impl, calls } = fetchStub(() => jsonResponse(200, {}));
    const bus = makeBus(impl, { failCreate: () => true });
    await expect(bus.createTask(spec())).rejects.toThrow(/Push-R1/);
    expect(calls).toHaveLength(0);
  });
});

describe('Cloud Tasks adapter: taskExists (reconciler pre-redrive check)', () => {
  it('GET 200 → true, 404 → false, other statuses throw', async () => {
    const statuses = [200, 404, 403];
    const { impl, calls } = fetchStub(() =>
      jsonResponse(statuses.shift()!, {})
    );
    const bus = makeBus(impl);
    await expect(bus.taskExists('t-g0')).resolves.toBe(true);
    await expect(bus.taskExists('t-g0')).resolves.toBe(false);
    await expect(bus.taskExists('t-g0')).rejects.toThrow(/GetTask .* 403/);
    expect(calls[0].url).toBe(`${API}/tasks/t-g0`);
    expect(calls[0].init?.method).toBe('GET');
  });
});

describe('Cloud Tasks adapter: auth & env wiring', () => {
  it('default token provider hits the metadata server once and caches until expiry', async () => {
    const { impl, calls } = fetchStub((url) =>
      url.startsWith('http://metadata.google.internal/')
        ? jsonResponse(200, { access_token: 'mt-token', expires_in: 3600 })
        : jsonResponse(200, {})
    );
    const bus = makeBus(impl, { accessToken: undefined });

    await bus.createTask(spec());
    await bus.createTask(spec({ taskId: dispatchTaskId(ATTEMPT_ID, 1) }));

    // 1 次 metadata + 2 次 CreateTask:token 在实例内缓存。
    expect(calls).toHaveLength(3);
    expect(calls[0].url).toContain('metadata.google.internal');
    expect(
      (calls[0].init?.headers as Record<string, string>)['Metadata-Flavor']
    ).toBe('Google');
    expect(
      (calls[1].init?.headers as Record<string, string>).authorization
    ).toBe('Bearer mt-token');
  });

  it('cloudTasksBusFromEnv lists every missing env instead of half-configuring', () => {
    expect(() => cloudTasksBusFromEnv({} as NodeJS.ProcessEnv)).toThrow(
      /GCP_PROJECT_ID, CLOUD_TASKS_LOCATION, CLOUD_TASKS_QUEUE, TASK_INVOKER_SA/
    );
  });

  it('cloudTasksBusFromEnv builds a working bus from env values', async () => {
    const { impl, calls } = fetchStub(() => jsonResponse(200, {}));
    const bus = cloudTasksBusFromEnv(
      {
        GCP_PROJECT_ID: 'demo-project',
        CLOUD_TASKS_LOCATION: 'us-central1',
        CLOUD_TASKS_QUEUE: 'generation-dispatch',
        TASK_INVOKER_SA: 'task-invoker@example-project.iam.gserviceaccount.com',
      } as unknown as NodeJS.ProcessEnv,
      { fetchImpl: impl, accessToken: async () => 'env-token' }
    );
    await expect(bus.createTask(spec())).resolves.toBe('created');
    expect(calls[0].url).toBe(`${API}/tasks`);
  });
});

describe('fakeTaskBus (in-memory port double for W1-E tests)', () => {
  it('is idempotent on task id and honours the failure injection switch', async () => {
    const fake = fakeTaskBus();
    await expect(fake.bus.createTask(spec())).resolves.toBe('created');
    await expect(fake.bus.createTask(spec())).resolves.toBe('already_exists');
    await expect(fake.bus.taskExists(spec().taskId)).resolves.toBe(true);

    fake.tasks.delete(spec().taskId); // 模拟 task 已执行(R3 重驱前确认形态)
    await expect(fake.bus.taskExists(spec().taskId)).resolves.toBe(false);

    fake.failCreate = true;
    await expect(
      fake.bus.createTask(spec({ taskId: dispatchTaskId(ATTEMPT_ID, 1) }))
    ).rejects.toThrow(/injected/);
    expect(fake.tasks.size).toBe(0);
  });
});
