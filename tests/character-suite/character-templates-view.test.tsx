// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';

vi.mock('next/image', () => ({
  default: ({
    unoptimized,
    fill,
    alt = '',
    ...props
  }: React.ComponentProps<'img'> & { unoptimized?: boolean; fill?: boolean }) => (
    // eslint-disable-next-line @next/next/no-img-element -- isolated DOM contract test
    <img {...props} alt={alt} />
  ),
}));

const { CharacterTemplatesView } = await import(
  '@/shared/blocks/character-suite/character-templates-view'
);

function character(id: string, name: string, style: string): TemplatePreset {
  return {
    id: `char-${id}`,
    name,
    poster: `https://media.test/templates/v1/character/char-${id}/cover.webp`,
    posterWidth: 1200,
    posterHeight: 800,
    prompt: `Full body portrait of ${name}`,
    resourceType: 'character',
    tool: 'create-character',
    style,
  };
}
const TEMPLATES = [character('blake', 'Blake', 'Photorealistic'), character('jingles', 'Jingles', 'Pixar')];
const INTRO = {
  title: 'Create Character',
  description: 'Design original characters from any idea or image',
  previewVideoUrl: 'https://media.test/templates/v1/intro/create-character/video.mp4',
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('CharacterTemplatesView(SSR 列表 + intro hero)', () => {
  it('hero 取 intro;每条一张卡(封面 + 名字);Recreate 把整条 preset 报给宿主', async () => {
    const onRecreate = vi.fn();
    await act(async () =>
      root.render(<CharacterTemplatesView templates={TEMPLATES} intro={INTRO} onRecreate={onRecreate} />)
    );
    expect(container.textContent).toContain('Create Character');
    expect(container.textContent).toContain('Design original characters from any idea or image');
    expect(
      container.querySelector<HTMLVideoElement>('video[aria-label="Create Character template preview"]')?.getAttribute('src')
    ).toBe(INTRO.previewVideoUrl);
    const opens = container.querySelectorAll('[data-testid="character-template-open"]');
    expect(opens).toHaveLength(2);
    expect(container.textContent).toContain('Blake');
    expect(container.textContent).toContain('Jingles');
    expect(
      container.querySelector('img[src="https://media.test/templates/v1/character/char-blake/cover.webp"]')
    ).not.toBeNull();
    const recreate = container.querySelectorAll<HTMLButtonElement>('[data-testid="character-template-card-recreate"]');
    await act(async () => recreate[1].click());
    expect(onRecreate).toHaveBeenCalledTimes(1);
    expect(onRecreate.mock.calls[0][0].id).toBe('char-jingles');
    expect(onRecreate.mock.calls[0][0].style).toBe('Pixar');
  });

  it('详情弹层:PROMPT + SETTINGS chips(模型 + 风格)+ Recreate', async () => {
    const onRecreate = vi.fn();
    await act(async () =>
      root.render(<CharacterTemplatesView templates={TEMPLATES} intro={INTRO} onRecreate={onRecreate} />)
    );
    await act(async () => container.querySelectorAll<HTMLButtonElement>('[data-testid="character-template-open"]')[0].click());
    const detail = document.body.querySelector('[data-testid="character-template-detail"]');
    expect(detail?.textContent).toContain('Full body portrait of Blake');
    expect(detail?.textContent).toContain('nano-banana-pro');
    expect(detail?.textContent).toContain('Photorealistic');
    await act(async () => document.body.querySelector<HTMLButtonElement>('[data-testid="character-template-recreate"]')!.click());
    expect(onRecreate.mock.calls[0][0].id).toBe('char-blake');
  });

  it('intro 为 null:hero 退回固定文案、无视频;列表为空给文案', async () => {
    await act(async () =>
      root.render(<CharacterTemplatesView templates={[]} intro={null} onRecreate={() => undefined} />)
    );
    expect(container.textContent).toContain('Create Character');
    expect(container.querySelector('video')).toBeNull();
    expect(container.textContent).toContain('Official characters are temporarily unavailable.');
  });
});
