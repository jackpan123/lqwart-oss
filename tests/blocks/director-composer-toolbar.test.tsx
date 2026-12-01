// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import en from '@/config/locale/messages/en/pages/director-studio.json';
import zh from '@/config/locale/messages/zh/pages/director-studio.json';
import { DirectorComposerToolbar } from '@/shared/blocks/director/director-composer-toolbar';
import {
  DIRECTOR_PROMPT_TEMPLATES,
  DIRECTOR_SKILLS,
  directorSkillById,
  directorSkillPrompt,
  directorTemplateStyleImage,
} from '@/shared/contracts/director-composer-presets';
import { DIRECTOR_STYLES } from '@/shared/contracts/director-styles';

import { renderDirector } from '../helpers/director-intl';

/** composer 工具行(D2):技能 / 风格 / 资产 / 模板。 */
beforeEach(() =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ success: true, data: [] }))
  )
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(
  skillId: Parameters<typeof DirectorComposerToolbar>[0]['skillId'] = null
) {
  const api = {
    disabled: false,
    fillText: vi.fn(),
    toggleMentionPicker: vi.fn(),
  };
  const onSkillChange = vi.fn();
  const onStyleChange = vi.fn();
  renderDirector(
    <DirectorComposerToolbar
      api={api}
      storyId="film"
      skillId={skillId}
      onSkillChange={onSkillChange}
      styleId={null}
      onStyleChange={onStyleChange}
    />
  );
  return { api, onSkillChange, onStyleChange };
}

describe('director composer presets', () => {
  it('has copy for every skill in both languages', () => {
    for (const skill of DIRECTOR_SKILLS) {
      for (const messages of [zh, en]) {
        const copy = (
          messages.composer.skills as Record<
            string,
            { name: string; desc: string; placeholder: string }
          >
        )[skill.id];
        expect(copy?.name, skill.id).toBeTruthy();
        expect(copy?.desc, skill.id).toBeTruthy();
        expect(copy?.placeholder, skill.id).toBeTruthy();
      }
    }
  });

  it('only points template thumbnails at styles we host', () => {
    const ids = new Set(DIRECTOR_STYLES.map((style) => style.id));
    for (const template of DIRECTOR_PROMPT_TEMPLATES) {
      expect(ids.has(template.styleId), template.id).toBe(true);
    }
  });

  it('puts the skill methodology before the user text, verbatim', () => {
    const skill = directorSkillById('storyboard_video');
    expect(skill).not.toBeNull();
    const prompt = directorSkillPrompt(skill!, '一个女孩在雨夜等车');
    expect(prompt.endsWith('\n\n一个女孩在雨夜等车')).toBe(true);
    expect(prompt).toContain('Storyboard to video');
    expect(directorSkillById('nope')).toBeNull();
  });
});

describe('DirectorComposerToolbar', () => {
  it('selects an owned custom skill by id without adding instructions to the public draft', async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        success: true,
        data: [
          {
            id: 'dps_11111111-1111-4111-8111-111111111111',
            kind: 'skill',
            title: '雨夜导演',
            description: '同一角色连续镜头',
            content: '先读原剧本',
          },
        ],
      })
    );
    const { api, onSkillChange } = setup();
    fireEvent.click(screen.getByRole('button', { name: /技能/ }));
    fireEvent.click(await screen.findByRole('option', { name: /雨夜导演/ }));
    expect(onSkillChange).toHaveBeenCalledWith(
      'dps_11111111-1111-4111-8111-111111111111'
    );
    expect(api.fillText).not.toHaveBeenCalled();
  });
  it('fills repeated template slots consistently and never submits the prompt', async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        success: true,
        data: [
          {
            id: 'dps_22222222-2222-4222-8222-222222222222',
            kind: 'template',
            title: '连续等车',
            description: '',
            content: '{{人物}} 等车，镜头转向 {{人物}}。',
          },
        ],
      })
    );
    const { api } = setup();
    fireEvent.click(screen.getByRole('button', { name: /模板/ }));
    fireEvent.click(screen.getByRole('button', { name: '我的模板' }));
    fireEvent.click(await screen.findByRole('button', { name: /^连续等车/ }));
    expect(api.fillText).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('人物'), {
      target: { value: '林晚' },
    });
    fireEvent.click(screen.getByRole('button', { name: '使用模板' }));
    expect(api.fillText).toHaveBeenCalledWith('林晚 等车，镜头转向 林晚。');
  });
  it('picks a skill from the 技能 menu', () => {
    const { onSkillChange } = setup();
    fireEvent.click(screen.getByRole('button', { name: /技能/ }));
    fireEvent.click(screen.getByRole('option', { name: /故事板做视频/ }));
    expect(onSkillChange).toHaveBeenCalledWith('storyboard_video');
  });

  it('shows the selected skill name and can clear it', () => {
    const { onSkillChange } = setup('action_director');
    fireEvent.click(screen.getByRole('button', { name: /武打动作与特效导演/ }));
    fireEvent.click(screen.getByRole('button', { name: '不使用技能' }));
    expect(onSkillChange).toHaveBeenCalledWith(null);
  });

  it('opens the reference picker on characters for 资产', () => {
    const { api } = setup();
    fireEvent.mouseDown(screen.getByRole('button', { name: /资产/ }));
    expect(api.toggleMentionPicker).toHaveBeenCalledWith(
      'entity',
      expect.any(HTMLElement)
    );
  });

  it('fills the prompt from a template without sending', () => {
    const { api } = setup();
    fireEvent.click(screen.getByRole('button', { name: /模板/ }));
    const first = DIRECTOR_PROMPT_TEMPLATES[0];
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(first.title.zh) })
    );
    expect(api.fillText).toHaveBeenCalledWith(first.prompt.zh);
  });
});

describe('template thumbnails', () => {
  it('gives every template its own image when its style has enough samples', () => {
    const styles = DIRECTOR_STYLES.map((style) => ({
      id: style.id,
      images: Array.from({ length: 8 }, (_, i) => `/samples/${style.id}/${i}.png`),
    }));
    const images = DIRECTOR_PROMPT_TEMPLATES.map((tpl) =>
      directorTemplateStyleImage(tpl, styles)
    );
    expect(images.every(Boolean)).toBe(true);
    expect(new Set(images).size).toBe(images.length);
  });

  it('shows no thumbnail when the style has no sample images', () => {
    const bare = DIRECTOR_STYLES.map((style) => ({ id: style.id, images: [] }));
    expect(directorTemplateStyleImage(DIRECTOR_PROMPT_TEMPLATES[0], bare)).toBeNull();
  });
});
