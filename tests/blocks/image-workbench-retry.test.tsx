// @vitest-environment happy-dom
/**
 * LQW-177:图片工作台整批提交(submitBatch)遇到瞬时错误(HTTP 5xx / 响应体
 * 非 JSON / fetch 抛错)要按同一幂等键自动重试;重试用尽后,用户只重试失败
 * 的那几单(同一 Idempotency-Key),已受理的单不换新键重发。
 *
 * 渲染真实的 `ImageWorkbench` + `CreationFormPanel`(camera-angle-control 面,
 * 勾 `Create all angles` = anglePresets.length 即 11 单同 formId),只 mock
 * fetch 与本票行为无关的叶子组件(与 tests/blocks/creation-form-panel.test.tsx
 * 同一条纪律;不 mock 被测组件本体,见
 * docs/engineering-notes/mocked-component-hides-its-own-defect.md)。
 *
 * 11 单同 formId 的服务端最小间隔节流(LQW-103)用的是真实时钟(workbench
 * 没有给 runPacedSubmissions 传 now/sleep 注入点),所以这里的重活用例是
 * 真实等待,不是假时钟 —— per-test timeout 相应放宽。
 */
import { act } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImageModel } from '@/shared/blocks/image-suite/types';

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({
    children,
    ...rest
  }: {
    children: React.ReactNode;
    'aria-label'?: string;
  }) => <a aria-label={rest['aria-label']}>{children}</a>,
}));

const setIsShowSignModal = vi.fn();
const refreshCredits = vi.hoisted(() => vi.fn());
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'u1' },
    credits: null,
    setIsShowSignModal,
    refreshCredits,
  }),
}));
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element -- 测试桩,不走优化管线
  default: ({ src, alt }: { src: string; alt?: string }) => (
    <img src={src} alt={alt ?? ''} />
  ),
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn() }),
}));
// TipTap 在 happy-dom 里立不起来;这一面没有 prompt 字段用不到它,但
// fields.tsx 静态 import 它,不 mock 会在模块装载期就试着立 TipTap。
vi.mock('@/shared/blocks/image-suite/prompt-editor', () => ({
  PromptEditor: ({
    value,
    onChange,
    placeholder,
    ariaLabel,
  }: {
    value: string;
    onChange: (value: string) => void;
    placeholder: string;
    ariaLabel?: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
// 浮层/弹层/资产库/在途卡片这些叶子组件与本票的提交-重试行为无关,只管
// 面板/工作台把它们挂在了哪里(那些另有自己的测试)。
vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: ({ open }: { open: boolean }) =>
    open ? <div data-testid="stub-model-selector" /> : null,
}));
vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: ({ open }: { open: boolean }) =>
    open ? <div data-testid="stub-reference-picker" /> : null,
}));
vi.mock('@/shared/blocks/image-suite/brand-kit-panel', () => ({
  BrandKitPanel: ({ open }: { open: boolean }) =>
    open ? <div data-testid="stub-brand-kit" /> : null,
}));
vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/asset-confirm-dialog', () => ({
  AssetConfirmDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/prompt-tools-dialogs', () => ({
  ImageToPromptDialog: () => null,
  PromptExpandDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/reference-preview-lightbox', () => ({
  ReferencePreviewLightbox: () => null,
}));
vi.mock('@/shared/blocks/image-suite/asset-anchored-popover', () => ({
  AssetAnchoredPopover: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock('@/shared/blocks/image-suite/provider-icons', () => ({
  ModelBrandIcon: () => <span data-testid="stub-brand-icon" />,
}));
vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => <nav data-testid="stub-dock" />,
}));
// 资产库/在途占位卡是工作台右栏的加法,与提交总线的重试语义无关。
vi.mock('@/shared/blocks/image-suite/asset-library', () => ({
  AssetLibrary: ({ leadingCells }: { leadingCells?: React.ReactNode[] }) => (
    <div>{leadingCells}</div>
  ),
}));
// 在途卡只给一颗「结单」钮(completed / failed 各一),用来触发 onSettled。
vi.mock('@/shared/blocks/image-suite/generation-cell', () => ({
  FailedGenerationCell: () => null,
  LiveGenerationCell: ({
    jobId,
    onSettled,
  }: {
    jobId: string;
    onSettled: (jobId: string, view: unknown) => void;
  }) => (
    <>
      <button
        type="button"
        data-settle-completed={jobId}
        onClick={() => onSettled(jobId, { status: 'completed' })}
      />
      <button
        type="button"
        data-settle-failed={jobId}
        onClick={() =>
          onSettled(jobId, { status: 'failed', errorCode: 'provider_error' })
        }
      />
    </>
  ),
}));

/*
 * happy-dom 在 node 26 下没有 window.localStorage(node 自带的实验性实现把它
 * 顶掉,值恒 undefined):补一对内存 Storage —— SuiteShell 的面板宽度记忆、
 * creation-memory 都靠它。
 */
function memoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
  };
}
for (const name of ['localStorage', 'sessionStorage'] as const) {
  const storage = memoryStorage();
  Object.defineProperty(window, name, { value: storage, configurable: true });
  Object.defineProperty(globalThis, name, {
    value: storage,
    configurable: true,
  });
}

const { ImageWorkbench } = await import(
  '@/shared/blocks/image-suite/workbench'
);
const { toolBySlug } = await import('@/shared/blocks/image-suite/data');

/** Camera Angle Control 钉死的那条 i2i 模型(见 data.ts CAMERA_ANGLE_MODEL)。 */
const CAMERA_MODEL_SLUG = 'gemini-3.1-flash-image';

function model(
  overrides: Partial<ImageModel> & Pick<ImageModel, 'slug'>
): ImageModel {
  return {
    routeSlug: overrides.slug,
    name: overrides.slug,
    tagline: '',
    description: '',
    provider: 'test',
    vendorFilter: 'Test',
    badges: [],
    featureTags: [],
    refImagesMax: 10,
    refImageMaxMb: 20,
    credits: 5,
    ratios: ['1:1', '3:4', '4:3', '16:9'],
    resolutionTiers: ['1K', '2K'],
    countMax: 8,
    i2i: true,
    autoPolishDefault: false,
    ...overrides,
  };
}

const MODELS = [
  model({
    slug: CAMERA_MODEL_SLUG,
    routeSlug: 'nano-banana-2',
    name: 'Nano Banana 2',
  }),
];

const tool = toolBySlug('camera-angle-control')!;

// —— fetch 桩:'/api/forms/creations/*' 的每一次调用按脚本演；上传/在途
//    job 查询各自定死答案(与本票行为无关)。 ——
type Outcome =
  | 'ok'
  | '503-nonjson'
  | 'network-error'
  | { code: string; retryAfterMs?: number };

interface LoggedCall {
  idem: string;
  at: number;
}

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function nonJsonResponse(status: number) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      throw new SyntaxError('Unexpected token e in JSON at position 0');
    },
  } as unknown as Response;
}

function createFormsFetch(script: (callIndex: number) => Outcome) {
  const calls: LoggedCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/storage/upload-image')) {
      return jsonResponse(200, {
        data: { urls: ['https://media.test/source.png'] },
      });
    }
    if (url.includes('/api/jobs/active')) {
      return { ok: false } as unknown as Response;
    }
    if (!url.includes('/api/forms/creations/')) {
      throw new Error(`unexpected fetch: ${url}`);
    }
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const idem = headers['Idempotency-Key'];
    const callIndex = calls.length;
    calls.push({ idem, at: Date.now() });
    const outcome = script(callIndex);
    if (outcome === 'network-error') throw new TypeError('Failed to fetch');
    if (outcome === '503-nonjson') return nonJsonResponse(503);
    if (outcome === 'ok') {
      return jsonResponse(200, {
        success: true,
        data: { jobId: `job-${callIndex}`, state: 'ACCEPTED' },
      });
    }
    return jsonResponse(outcome.code === 'rate_limited' ? 429 : 400, {
      success: false,
      error: {
        code: outcome.code,
        message: 'nope',
        retryAfterMs: outcome.retryAfterMs,
      },
    });
  });
  return { fn, calls };
}

let unmount: (() => void) | null = null;

beforeEach(() => {
  refreshCredits.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/en/suite/camera-angle-control');
});

afterEach(() => {
  unmount?.();
  unmount = null;
  cleanup();
  vi.unstubAllGlobals();
});

/** 挂载工作台并传一张源图(camera-angle-control 的必填上传槽)。 */
async function mountWithSourceUpload(fetchMock: typeof fetch) {
  vi.stubGlobal('fetch', fetchMock);
  const { container, unmount: doUnmount } = render(
    <ImageWorkbench tool={tool} models={MODELS} />
  );
  unmount = doUnmount;

  const fileInput = container.querySelector(
    'input[type="file"]'
  ) as HTMLInputElement;
  const file = new File(['x'], 'source.png', { type: 'image/png' });
  await act(async () => {
    fireEvent.change(fileInput, { target: { files: [file] } });
  });

  const generateButton = () =>
    container.querySelector('button[type="submit"]') as HTMLButtonElement;
  await waitFor(() => expect(generateButton().disabled).toBe(false));

  return { container, generateButton };
}

const checkCreateAllAngles = () => {
  const checkbox = screen.getByLabelText(
    'Create all angles'
  ) as HTMLInputElement;
  fireEvent.click(checkbox);
  expect(checkbox.checked).toBe(true);
};

describe('ImageWorkbench × CreationFormPanel — camera-angle-control 整批提交重试(LQW-177)', () => {
  it('11 单同 formId,第 4 单先 503 非 JSON 再受理:全部受理,重试沿用同一 Idempotency-Key,面板无错误行', async () => {
    // 第 4 单(index 3)第一次 503 非 JSON,第二次(retry)受理;其余全部一次受理。
    const script = (callIndex: number): Outcome =>
      callIndex === 3 ? '503-nonjson' : 'ok';
    const { fn, calls } = createFormsFetch(script);
    const { container, generateButton } = await mountWithSourceUpload(fn);
    checkCreateAllAngles();

    await act(async () => {
      generateButton().click();
    });

    // 11 单全受理 = 12 次 POST(第 4 单多一次重试)。
    await waitFor(() => expect(calls).toHaveLength(12), { timeout: 25_000 });

    expect(container.querySelector('[role="alert"]')).toBeNull();
    // 第 4 单两次请求(index 3、4)用同一个 Idempotency-Key。
    expect(calls[4].idem).toBe(calls[3].idem);
    expect(calls[4].idem).toBeTruthy();
    // 重试等了退避(没有 retryAfterMs 时 max(minIntervalMs, 1500×1))。
    expect(calls[4].at - calls[3].at).toBeGreaterThanOrEqual(1500);
  }, 30_000);

  it('第 4 单连续 3 次 503(重试用尽):面板出现错误行 + Retry failed (1),点击只发 1 个 POST,Key 与先前相同', async () => {
    const script = (callIndex: number): Outcome =>
      callIndex === 3 || callIndex === 4 || callIndex === 5
        ? '503-nonjson'
        : 'ok';
    const { fn, calls } = createFormsFetch(script);
    const { container, generateButton } = await mountWithSourceUpload(fn);
    checkCreateAllAngles();

    await act(async () => {
      generateButton().click();
    });

    // 10 单受理 + 第 4 单 3 次全败 = 13 次 POST。
    await waitFor(() => expect(calls).toHaveLength(13), { timeout: 30_000 });

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(
      '1/11 submissions failed. Retry failed to resend only those.'
    );
    const retryButton = screen.getByRole('button', {
      name: /Retry failed \(1\)/,
    });

    const failedIdem = calls[3].idem;
    expect(calls[4].idem).toBe(failedIdem);
    expect(calls[5].idem).toBe(failedIdem);

    await act(async () => {
      fireEvent.click(retryButton);
    });

    // 只重发那 1 单,沿用同一个 Key。
    await waitFor(() => expect(calls).toHaveLength(14), { timeout: 10_000 });
    expect(calls[13].idem).toBe(failedIdem);
  }, 45_000);

  it('第 4 单 fetch 抛 TypeError(网络断):与 503 同样按可重试处理,重试沿用同一 Key', async () => {
    const script = (callIndex: number): Outcome =>
      callIndex === 3 ? 'network-error' : 'ok';
    const { fn, calls } = createFormsFetch(script);
    const { container, generateButton } = await mountWithSourceUpload(fn);
    checkCreateAllAngles();

    await act(async () => {
      generateButton().click();
    });

    await waitFor(() => expect(calls).toHaveLength(12), { timeout: 25_000 });

    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(calls[4].idem).toBe(calls[3].idem);
  }, 30_000);

  it('部分失败后点 Generate(不是 Retry failed):发一整批 11 个新请求,行为与今天一致', async () => {
    let phase: 'first' | 'second' = 'first';
    const script = (callIndex: number): Outcome => {
      if (phase === 'first') {
        return callIndex === 3 || callIndex === 4 || callIndex === 5
          ? '503-nonjson'
          : 'ok';
      }
      return 'ok';
    };
    const { fn, calls } = createFormsFetch(script);
    const { container, generateButton } = await mountWithSourceUpload(fn);
    checkCreateAllAngles();

    await act(async () => {
      generateButton().click();
    });
    await waitFor(() => expect(calls).toHaveLength(13), { timeout: 30_000 });
    expect(container.querySelector('[role="alert"]')).not.toBeNull();

    phase = 'second';
    const callsBeforeSecond = calls.length;
    await waitFor(() => expect(generateButton().disabled).toBe(false));
    await act(async () => {
      generateButton().click();
    });

    // 第二次点 Generate 是一整批 11 个新请求(不是只发失败的那几单)。
    await waitFor(() => expect(calls.length - callsBeforeSecond).toBe(11), {
      timeout: 25_000,
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
  }, 60_000);
});

describe('ImageWorkbench × CreationFormPanel — 4xx 明确错误不重试(no-regression,LQW-177)', () => {
  it('insufficient_credits:不重试,只发 1 次', async () => {
    const { fn, calls } = createFormsFetch(() => ({
      code: 'insufficient_credits',
    }));
    const { container, generateButton } = await mountWithSourceUpload(fn);

    await act(async () => {
      generateButton().click();
    });

    await waitFor(() => expect(calls).toHaveLength(1));
    // 单单一批,发出后不再等,立刻能看到错误行。
    await waitFor(() =>
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        'Not enough credits — top up and try again.'
      )
    );
    // 稳一拍确认没有隐藏重试在路上。
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(calls).toHaveLength(1);
  }, 10_000);

  it('validation:不重试,只发 1 次', async () => {
    const { fn, calls } = createFormsFetch(() => ({ code: 'validation' }));
    const { container, generateButton } = await mountWithSourceUpload(fn);

    await act(async () => {
      generateButton().click();
    });

    await waitFor(() =>
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        'Generation request failed — please try again later.'
      )
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(calls).toHaveLength(1);
  }, 10_000);

  it('unauthenticated:不重试,只发 1 次,且弹登录框', async () => {
    setIsShowSignModal.mockClear();
    const { fn, calls } = createFormsFetch(() => ({ code: 'unauthenticated' }));
    const { generateButton } = await mountWithSourceUpload(fn);

    await act(async () => {
      generateButton().click();
    });

    await waitFor(() => expect(setIsShowSignModal).toHaveBeenCalledWith(true));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(calls).toHaveLength(1);
  }, 10_000);
});

describe('ImageWorkbench 页头积分刷新(LQW-190)', () => {
  it('11 单同批全受理:受理后只刷新一次;失败单据结单再刷新一次,成功单据结单再刷新一次', async () => {
    const { fn, calls } = createFormsFetch(() => 'ok');
    const { container, generateButton } = await mountWithSourceUpload(fn);
    checkCreateAllAngles();

    await act(async () => {
      generateButton().click();
    });
    await waitFor(() => expect(calls).toHaveLength(11), { timeout: 25_000 });
    await waitFor(() => expect(refreshCredits).toHaveBeenCalledTimes(1));

    // 结单失败:同样刷新一次。
    await act(async () => {
      fireEvent.click(container.querySelector('[data-settle-failed="job-0"]')!);
    });
    expect(refreshCredits).toHaveBeenCalledTimes(2);

    // 结单成功:再刷新一次。
    await act(async () => {
      fireEvent.click(
        container.querySelector('[data-settle-completed="job-1"]')!
      );
    });
    expect(refreshCredits).toHaveBeenCalledTimes(3);
  }, 40_000);

  it('整批一单都没受理:不刷新', async () => {
    const { fn } = createFormsFetch(() => ({ code: 'insufficient_credits' }));
    const { generateButton } = await mountWithSourceUpload(fn);
    await act(async () => {
      generateButton().click();
    });
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThan(0));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(refreshCredits).not.toHaveBeenCalled();
  }, 30_000);
});
