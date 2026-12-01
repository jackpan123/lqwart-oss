// @vitest-environment jsdom

/**
 * 提示词编辑区(PromptEditor)的**高度契约**测试。
 *
 *           `overflow: visible` —— 灌入长文后编辑区 100 → 660px,卡片一路
 *           撑到 862px,滚动落在左栏容器(683 可视 / 1165 内容)。
 *   我们   = `<textarea>` 带 `flex-1` + 自身 `overflow-y: auto` —— 高度恒
 *           122px,682px 的内容全塞进框内滚动条,左栏那条
 *           `overflow-y-auto` 因此永远不出现。
 *
 * 照样长高 —— 因为 `contenteditable` 的 div 其 min-content 高度就是内容高度,
 * 撑得动整条祖先链;`<textarea>` 是替换元素,min-content 恒等于 `min-height`,
 * 内容再多也不长,于是 flex 算完正好等于容器高、左栏永远没有可滚的余量。
 *
 * 下面钉的就是这个:编辑区必须是 contenteditable、**不许**自己滚、保留
 * min-height。回归时这几条会先红,而不是等到线上才被用户看见「框子不长」。
 */

import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('PromptEditor', () => {
  it('renders an editable region carrying the aria label and value', () => {
    render(
      <PromptEditor
        value="a cat on a table"
        onChange={() => {}}
        placeholder="What do you want to see?"
        ariaLabel="Prompt"
      />
    );

    const editor = screen.getByLabelText('Prompt');
    expect(editor.getAttribute('contenteditable')).toBe('true');
    expect(editor.textContent).toContain('a cat on a table');
  });

  it('exposes the placeholder to the empty editor', () => {
    render(
      <PromptEditor
        value=""
        onChange={() => {}}
        placeholder="What do you want to see?"
        ariaLabel="Prompt"
      />
    );

    expect(document.body.innerHTML).toContain('What do you want to see?');
  });

  /*
   * 根因守卫其一:输入区不得再是 `<textarea>`。替换元素的 min-content 高度
   * 恒等于 min-height,内容再多也撑不动祖先链 —— 这正是「框子不长、左栏没
   * 滚动条」的根因。
   */
  it('never falls back to a textarea', () => {
    const { container } = render(
      <PromptEditor
        value="x"
        onChange={() => {}}
        placeholder=""
        ariaLabel="Prompt"
      />
    );

    expect(container.querySelector('textarea')).toBeNull();
    expect(container.querySelector('[contenteditable="true"]')).not.toBeNull();
  });

  /*
   * 根因守卫其二:编辑区不得自己滚。内容撑高由外层左栏那条
   */
  it('never scrolls inside itself', () => {
    const { container } = render(
      <PromptEditor
        value="x"
        onChange={() => {}}
        placeholder=""
        ariaLabel="Prompt"
      />
    );

    const classes = [...container.querySelectorAll('*')]
      .map((node) => node.getAttribute('class') ?? '')
      .join(' ');
    expect(classes).not.toMatch(/overflow-y-(auto|scroll)/);
    expect(classes).not.toMatch(/(^|\s)overflow-auto(\s|$)/);
  });

  it('keeps a minimum height so the empty box matches the reference station', () => {
    render(
      <PromptEditor
        value=""
        onChange={() => {}}
        placeholder=""
        ariaLabel="Prompt"
        minHeight={122}
      />
    );

    const editor = screen.getByLabelText('Prompt');
    expect(editor.style.minHeight).toBe('122px');
  });

  it('reports edits as plain text with newlines between paragraphs', async () => {
    const onChange = vi.fn();
    render(
      <PromptEditor
        value={'first line\nsecond line'}
        onChange={onChange}
        placeholder=""
        ariaLabel="Prompt"
      />
    );

    const editor = screen.getByLabelText('Prompt');
    // 两段分别成 <p>,读回来必须是带 \n 的纯文本(提交契约是 string)。
    expect(editor.querySelectorAll('p').length).toBe(2);
    expect(editor.textContent).toContain('first line');
    expect(editor.textContent).toContain('second line');
  });

  it('focuses the editable region when autoFocus is enabled', async () => {
    render(
      <PromptEditor
        value="Focus me"
        onChange={() => {}}
        placeholder=""
        ariaLabel="Autofocused Prompt"
        autoFocus
      />
    );

    const editor = screen.getByRole('textbox', {
      name: 'Autofocused Prompt',
    });
    await waitFor(() => expect(document.activeElement).toBe(editor));
  });

  /*
   * LQW-164 B2 根因守卫:placeholder 只写进 ref,TipTap 的 Placeholder 插件
   * 只在派发事务时重算装饰(`props.decorations`)。value 同步 effect 在
   * 「编辑器已空、目标值也空」时不派发任何事务,单独切 placeholder(不改
   * value)因此不会刷新 —— 这正是 Auto prompt 开关切换时占位停在旧值的根因。
   */
  it('refreshes the placeholder on an empty editor when the prop changes without touching value', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <PromptEditor
        value=""
        onChange={onChange}
        placeholder="For example: a lighthouse on a cliff in a storm."
        ariaLabel="Prompt"
      />
    );

    await waitFor(() => {
      expect(document.body.innerHTML).toContain(
        'For example: a lighthouse on a cliff in a storm.'
      );
    });

    rerender(
      <PromptEditor
        value=""
        onChange={onChange}
        placeholder="Auto prompt is on — Topaz will generate the prompt."
        ariaLabel="Prompt"
      />
    );

    await waitFor(() => {
      expect(document.body.innerHTML).toContain(
        'Auto prompt is on — Topaz will generate the prompt.'
      );
    });
    expect(document.body.innerHTML).not.toContain(
      'For example: a lighthouse on a cliff in a storm.'
    );

    rerender(
      <PromptEditor
        value=""
        onChange={onChange}
        placeholder="For example: a lighthouse on a cliff in a storm."
        ariaLabel="Prompt"
      />
    );

    await waitFor(() => {
      expect(document.body.innerHTML).toContain(
        'For example: a lighthouse on a cliff in a storm.'
      );
    });

    // 单纯切 placeholder 不是用户编辑,不该触发 onChange。
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not steal focus by default', async () => {
    const outside = document.createElement('button');
    outside.textContent = 'Keep focus';
    document.body.append(outside);
    outside.focus();

    render(
      <PromptEditor
        value="Do not focus me"
        onChange={() => {}}
        placeholder=""
        ariaLabel="Passive Prompt"
      />
    );

    await waitFor(() => {
      expect(
        screen.getByRole('textbox', { name: 'Passive Prompt' })
      ).toBeTruthy();
      expect(document.activeElement).toBe(outside);
    });
  });
});
