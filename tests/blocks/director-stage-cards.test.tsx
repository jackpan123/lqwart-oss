// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DirectorChoiceCard,
  DirectorFilmSettingsCard,
  DirectorStoryboardPlanCard,
} from '@/shared/blocks/director/director-stage-cards';

import { renderDirector } from '../helpers/director-intl';

afterEach(cleanup);

describe('DirectorChoiceCard(固定选项门)', () => {
  const block = {
    blockType: 'choice' as const,
    askId: 'ask-c',
    question: '场景主图已生成，请确认是否满意？',
    options: ['满意，请继续', '我要修改'],
    hint: '您也可以在画布上点击场景主图查看、修改提示词。',
  };

  it('renders the question, full-width buttons and the hint', () => {
    renderDirector(
      <DirectorChoiceCard block={block} answered={false} onAnswer={() => {}} />
    );
    expect(screen.getByText(block.question)).toBeTruthy();
    expect(screen.getByRole('button', { name: '满意，请继续' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '我要修改' })).toBeTruthy();
    expect(screen.getByText(block.hint)).toBeTruthy();
  });

  it('sends the tapped label as the user message, once', () => {
    const onAnswer = vi.fn();
    renderDirector(
      <DirectorChoiceCard block={block} answered={false} onAnswer={onAnswer} />
    );
    fireEvent.click(screen.getByRole('button', { name: '我要修改' }));
    fireEvent.click(screen.getByRole('button', { name: '满意，请继续' }));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    const submission = onAnswer.mock.calls[0][0];
    expect(submission.displayText).toBe('我要修改');
    expect(submission.resumePayload).toMatchObject({
      action: 'choose',
      values: { choice: '我要修改' },
    });
  });
});

describe('DirectorFilmSettingsCard(艺术总监开场卡)', () => {
  const block = {
    blockType: 'film_settings' as const,
    askId: 'ask-f',
    aspectRatios: ['16:9', '9:16'],
    languages: ['zh', 'en', 'ja', 'ko'],
  };

  it('shows 影片比例 / 对白语言 and submits 信息已确认 with the picks', () => {
    const onAnswer = vi.fn();
    renderDirector(
      <DirectorFilmSettingsCard
        block={block}
        answered={false}
        onAnswer={onAnswer}
      />
    );
    expect(screen.getByText('画幅比例')).toBeTruthy();
    expect(screen.getByText('对白语言')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /9:16/ }));
    fireEvent.click(screen.getByRole('button', { name: '英文' }));
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    const submission = onAnswer.mock.calls[0][0];
    expect(submission.displayText).toBe('设置已保存');
    expect(submission.resumePayload).toMatchObject({
      action: 'confirm_film_settings',
      values: { aspect_ratio: '9:16', dialogue_language: 'en' },
    });
  });

  it('puts languages beyond the first three into the 更多 dropdown', () => {
    renderDirector(
      <DirectorFilmSettingsCard
        block={block}
        answered={false}
        onAnswer={() => {}}
      />
    );
    expect(screen.queryByRole('button', { name: '韩文' })).toBeNull();
    expect(screen.getByRole('combobox', { name: '更多语言' })).toBeTruthy();
  });
});

describe('DirectorStoryboardPlanCard(分镜方案卡)', () => {
  const block = {
    blockType: 'storyboard_plan' as const,
    askId: 'ask-s',
    models: [
      {
        slug: 'seedance-2.5',
        name: 'Seedance 2.5',
        resolutions: ['720p', '1080p'],
        referenceResolutions: ['480p', '720p'],
      },
      {
        slug: 'vidu-q4',
        name: 'Vidu Q4',
        resolutions: ['540p', '720p', '1080p', '2K', '4k'],
      },
    ],
    defaultModelSlug: 'seedance-2.5',
    defaultResolution: '720p',
  };

  it('defaults to 多图参考 with the reference-capable default model and submits it', () => {
    const onAnswer = vi.fn();
    renderDirector(
      <DirectorStoryboardPlanCard
        block={block}
        answered={false}
        onAnswer={onAnswer}
      />
    );
    expect(screen.getByText('参考图直出')).toBeTruthy();
    expect(screen.getByText('直接用参考图生成视频，更快、更省')).toBeTruthy();
    expect(screen.getByText('先出分镜图')).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: /参考图直出/ })
        .getAttribute('aria-pressed')
    ).toBe('true');
    /* 多图参考只列有参考能力的模型,清晰度取带参考档位。 */
    const select = screen.getByLabelText('视频模型') as HTMLSelectElement;
    expect([...select.options].map((option) => option.value)).toEqual([
      'seedance-2.5',
    ]);
    expect(screen.getByRole('button', { name: '480p' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '1080p' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    const submission = onAnswer.mock.calls[0][0];
    expect(submission.displayText).toBe('设置已保存');
    expect(submission.resumePayload).toMatchObject({
      action: 'confirm_storyboard_plan',
      values: { model: 'seedance-2.5', resolution: '720p', mode: 'multi_ref' },
    });
  });

  it('宫格图 lists every model and links resolutions to the model', () => {
    const onAnswer = vi.fn();
    renderDirector(
      <DirectorStoryboardPlanCard
        block={block}
        answered={false}
        onAnswer={onAnswer}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /先出分镜图/ }));
    expect(screen.queryByRole('button', { name: '4k' })).toBeNull();
    fireEvent.change(screen.getByLabelText('视频模型'), {
      target: { value: 'vidu-q4' },
    });
    expect(screen.getByRole('button', { name: '4k' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '540p' }));
    /* 切回多图参考:不支持参考的模型回到默认模型,清晰度随之联动。 */
    fireEvent.click(screen.getByRole('button', { name: /参考图直出/ }));
    fireEvent.click(screen.getByRole('button', { name: /先出分镜图/ }));
    fireEvent.change(screen.getByLabelText('视频模型'), {
      target: { value: 'vidu-q4' },
    });
    fireEvent.click(screen.getByRole('button', { name: '540p' }));
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(onAnswer.mock.calls[0][0].resumePayload).toMatchObject({
      action: 'confirm_storyboard_plan',
      values: { model: 'vidu-q4', resolution: '540p', mode: 'grid' },
    });
  });

  it('宫格图 only lists models that render from a storyboard frame and defaults to the first', () => {
    const onAnswer = vi.fn();
    renderDirector(
      <DirectorStoryboardPlanCard
        block={{
          ...block,
          models: [
            { ...block.models[0], imageResolutions: [] },
            {
              slug: 'minimax-h3',
              name: 'MiniMax H3',
              resolutions: ['768P', '2K'],
              imageResolutions: ['768P', '2K'],
            },
          ],
        }}
        answered={false}
        onAnswer={onAnswer}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /先出分镜图/ }));
    /* Seedance 2.5 只能文生 / 多图参考,画完分镜图也出不了片,不列。 */
    const select = screen.getByLabelText('视频模型') as HTMLSelectElement;
    expect([...select.options].map((option) => option.value)).toEqual([
      'minimax-h3',
    ]);
    fireEvent.click(screen.getByRole('button', { name: '2K' }));
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(onAnswer.mock.calls[0][0].resumePayload).toMatchObject({
      action: 'confirm_storyboard_plan',
      values: { model: 'minimax-h3', resolution: '2K', mode: 'grid' },
    });
  });

  it('disables 宫格图 when no model can render from a storyboard frame', () => {
    renderDirector(
      <DirectorStoryboardPlanCard
        block={{
          ...block,
          models: block.models.map((model) => ({
            ...model,
            imageResolutions: [],
          })),
        }}
        answered={false}
        onAnswer={() => {}}
      />
    );
    const grid = screen.getByRole('button', { name: /先出分镜图/ });
    expect(grid.hasAttribute('disabled')).toBe(true);
    expect(
      screen
        .getByRole('button', { name: /参考图直出/ })
        .getAttribute('aria-pressed')
    ).toBe('true');
  });

  it('falls back to 宫格图 when no model can shoot from reference images', () => {
    const onAnswer = vi.fn();
    renderDirector(
      <DirectorStoryboardPlanCard
        block={{
          ...block,
          models: [block.models[1]],
          defaultModelSlug: 'vidu-q4',
        }}
        answered={false}
        onAnswer={onAnswer}
      />
    );
    const multiRef = screen.getByRole('button', { name: /参考图直出/ });
    expect(multiRef.hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(onAnswer.mock.calls[0][0].resumePayload).toMatchObject({
      values: { model: 'vidu-q4', mode: 'grid' },
    });
  });
});
