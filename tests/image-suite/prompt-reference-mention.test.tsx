// @vitest-environment jsdom
/**
 * 参考区空着时 `@` 是普通字符。
 */
import { useState } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';
import {
  splitReferenceMentions,
  type PromptReferenceOption,
} from '@/shared/blocks/image-suite/prompt-reference-mention';

const IMAGE1: PromptReferenceOption = {
  label: 'image1',
  kind: 'image',
  url: 'https://media.test/cat.png',
  thumb: 'https://media.test/cat.png',
};
const VIDEO1: PromptReferenceOption = {
  label: 'video1',
  kind: 'video',
  url: 'https://media.test/clip.mp4',
  thumb: null,
};
const LOGO: PromptReferenceOption = {
  label: 'logo',
  kind: 'logo',
  url: 'https://media.test/logo.png',
  thumb: 'https://media.test/logo.png',
};

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('splitReferenceMentions', () => {
  it('只把候选里有的标签切成胶囊,其余原样;无候选逐字不变', () => {
    expect(
      splitReferenceMentions('@image1 walks past @video2 with @logo.', [
        IMAGE1,
        LOGO,
      ])
    ).toEqual([
      { type: 'referenceMention', attrs: { label: 'image1' } },
      { type: 'text', text: ' walks past @video2 with ' },
      { type: 'referenceMention', attrs: { label: 'logo' } },
      { type: 'text', text: '.' },
    ]);
    expect(splitReferenceMentions('@image1 x', [])).toEqual([
      { type: 'text', text: '@image1 x' },
    ]);
    // `@image10` 不是 `@image1`
    expect(splitReferenceMentions('@image10', [IMAGE1])).toEqual([
      { type: 'text', text: '@image10' },
    ]);
  });
});

function Host({
  initial,
  options,
}: {
  initial: string;
  options: readonly PromptReferenceOption[];
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <PromptEditor
        value={value}
        onChange={setValue}
        placeholder=""
        ariaLabel="Prompt"
        referenceMentions={{ options }}
      />
      <output data-testid="value">{value}</output>
    </>
  );
}

describe('PromptEditor · referenceMentions', () => {
  it('`@image1` 字样落成胶囊(缩略 + 标签),序列化回原文', async () => {
    render(
      <Host
        initial="A cat: @image1 by the sea, @video1 rolls."
        options={[IMAGE1, VIDEO1]}
      />
    );
    const editor = screen.getByLabelText('Prompt');
    await waitFor(() =>
      expect(editor.querySelectorAll('[data-reference-mention]')).toHaveLength(
        2
      )
    );
    const chips = [...editor.querySelectorAll('[data-reference-mention]')];
    expect(
      chips.map((chip) => chip.getAttribute('data-reference-mention'))
    ).toEqual(['image1', 'video1']);
    expect(chips[0].textContent).toContain('@image1');
    expect(chips[0].querySelector('img')?.getAttribute('src')).toBe(
      IMAGE1.thumb
    );
    // 视频候选没有缩略 → 画图标不画 <img>
    expect(chips[1].querySelector('img')).toBeNull();
    expect(screen.getByTestId('value').textContent).toBe(
      'A cat: @image1 by the sea, @video1 rolls.'
    );
  });

  it('候选变化:新加的引用让正文字样就地变胶囊,删掉的引用让胶囊回到文字', async () => {
    function Rig() {
      const [options, setOptions] = useState<readonly PromptReferenceOption[]>(
        []
      );
      return (
        <>
          <Host initial="Bring @image1 here" options={options} />
          <button type="button" onClick={() => setOptions([IMAGE1])}>
            add
          </button>
          <button type="button" onClick={() => setOptions([])}>
            drop
          </button>
        </>
      );
    }
    render(<Rig />);
    const editor = screen.getByLabelText('Prompt');
    await waitFor(() => expect(editor.textContent).toContain('@image1'));
    expect(editor.querySelector('[data-reference-mention]')).toBeNull();

    screen.getByText('add').click();
    await waitFor(() =>
      expect(editor.querySelector('[data-reference-mention]')).not.toBeNull()
    );
    expect(screen.getByTestId('value').textContent).toBe('Bring @image1 here');

    screen.getByText('drop').click();
    await waitFor(() =>
      expect(editor.querySelector('[data-reference-mention]')).toBeNull()
    );
    expect(editor.textContent).toContain('@image1');
    expect(screen.getByTestId('value').textContent).toBe('Bring @image1 here');
  });

  it('不给 referenceMentions 的面(图片工具等)完全不装扩展:字样就是字样', async () => {
    const onChange = vi.fn();
    render(
      <PromptEditor
        value="@image1 plain"
        onChange={onChange}
        placeholder=""
        ariaLabel="Prompt"
      />
    );
    const editor = screen.getByLabelText('Prompt');
    await waitFor(() => expect(editor.textContent).toContain('@image1 plain'));
    expect(editor.querySelector('[data-reference-mention]')).toBeNull();
  });
});
