// @vitest-environment happy-dom
import { act } from 'react';
import { fireEvent } from '@testing-library/react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  candidateProps: null as Record<string, unknown> | null,
}));

vi.mock('@/shared/blocks/image-suite/prompt-editor', () => ({
  PromptEditor: ({
    value,
    onChange,
    testId,
  }: {
    value: string;
    onChange: (value: string) => void;
    testId?: string;
  }) => (
    <textarea
      data-testid={testId}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

vi.mock('@/shared/blocks/character-suite/candidate-gallery', () => ({
  CandidateGallery: (props: Record<string, unknown>) => {
    state.candidateProps = props;
    return <div data-testid="candidate-gallery" />;
  },
}));

vi.mock('@/shared/blocks/character-suite/submit-candidates', () => ({
  submitCandidates: vi.fn(),
  submitErrorMessage: vi.fn(),
}));

const { DescribeFlow } = await import(
  '@/shared/blocks/character-suite/describe-flow'
);
const { submitCandidates } = await import(
  '@/shared/blocks/character-suite/submit-candidates'
);
const submitCandidatesMock = vi.mocked(submitCandidates);

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  state.candidateProps = null;
  submitCandidatesMock.mockReset();
  submitCandidatesMock.mockResolvedValue({ jobId: 'job-describe-1' });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <DescribeFlow
        models={[
          {
            canonicalId: 'seedream-4',
            label: 'Seedream 4',
            credits: 15,
          },
        ]}
        onClose={() => undefined}
      />
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('DescribeFlow layout', () => {
  it('uses the hero, editor, and action geometry', () => {
    const surface = document.body.querySelector(
      '[data-testid="character-describe-surface"]'
    );
    const hero = document.body.querySelector(
      '[data-testid="character-describe-heroes"]'
    );
    const heading = document.body.querySelector('h1');
    const editor = document.body.querySelector(
      '[data-testid="character-describe-editor"]'
    );
    const generate = document.body.querySelector(
      '[data-testid="character-describe-generate"]'
    );

    expect(surface?.className).toContain('max-w-[768px]');
    expect(surface?.className).toContain('pt-[92px]');
    expect(heading?.className).toContain('text-[27px]');
    expect(heading?.className).toContain('leading-[36px]');
    expect(hero?.className).toContain('w-[346px]');
    expect(editor?.className).toContain('mt-[39px]');
    expect(editor?.className).toContain('rounded-[12px]');
    expect(generate?.className).toContain('h-[46px]');
    expect(generate?.className).toContain('w-[145px]');
    expect(
      document.body.querySelector('[aria-label="Clear Prompt"]')
    ).not.toBeNull();
    expect(
      document.body.querySelector('[aria-label="Decrease image count"]')
    ).not.toBeNull();
    expect(
      document.body.querySelector('[aria-label="Increase image count"]')
    ).not.toBeNull();
    expect(generate?.textContent).toContain('60');
  });

  it('submits four styled candidates and carries the original description into finalization', async () => {
    const prompt = document.body.querySelector<HTMLTextAreaElement>(
      '[data-testid="character-describe-prompt"]'
    )!;
    await act(async () =>
      fireEvent.change(prompt, {
        target: { value: 'A weathered railway detective' },
      })
    );
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>(
          '[data-testid="character-describe-generate"]'
        )!
        .click();
    });

    // 提交契约整体钉死(不许换成 objectContaining):count 松掉就会放过
    // character:describe:* 的 resolve 补上的,这里跟着钉。
    expect(submitCandidatesMock).toHaveBeenCalledWith({
      canonicalId: 'seedream-4',
      prompt: expect.stringContaining('A weathered railway detective'),
      count: 4,
      resolutionTier: '2k',
    });
    expect(
      document.body.querySelector('[data-testid="candidate-gallery"]')
    ).not.toBeNull();
    expect(state.candidateProps).toMatchObject({
      jobId: 'job-describe-1',
      count: 4,
      seed: {
        canonicalId: 'seedream-4',
        count: 4,
        credits: 15,
        source: {
          flowType: 'description',
          shortDescription: 'A weathered railway detective',
        },
      },
    });
  });
});

describe('DescribeFlow model brand icon', () => {
  /**
   * 模型钮左侧那颗标必须跟着**所选模型**走。此前它是三根写死的彩色竖条
   * (形同 Seedream 的品牌标),选到 Nano Banana Pro 也不变 —— 用户实报。
   */
  it('renders the brand of the selected model and follows the dropdown', async () => {
    const localHost = document.createElement('div');
    document.body.appendChild(localHost);
    const localRoot = createRoot(localHost);
    await act(async () => {
      localRoot.render(
        <DescribeFlow
          models={[
            { canonicalId: 'seedream-4.0', label: 'Seedream 4', credits: 15 },
            {
              canonicalId: 'gemini-3-pro-image',
              label: 'Nano Banana Pro',
              credits: 195,
            },
          ]}
          onClose={() => undefined}
        />
      );
    });

    const brandOf = () =>
      localHost
        .querySelector('[data-testid="character-describe-model-brand"]')
        ?.getAttribute('data-model-brand');

    expect(brandOf()).toBe('seedream');

    await act(async () => {
      localHost
        .querySelector<HTMLButtonElement>(
          '[data-testid="character-describe-model"]'
        )!
        .click();
    });
    const nanoBanana = Array.from(
      localHost.querySelectorAll<HTMLButtonElement>('[role="option"]')
    ).find((node) => node.textContent?.includes('Nano Banana Pro'))!;
    await act(async () => nanoBanana.click());

    expect(brandOf()).toBe('google');
    await act(async () => localRoot.unmount());
  });
});
