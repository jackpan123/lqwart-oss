// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DirectorChatMessages } from '@/shared/blocks/director/director-chat';
import { DirectorScriptDialog } from '@/shared/blocks/director/director-script-dialog';
import type { DirectorScene } from '@/shared/contracts/director';

import { renderDirector } from '../helpers/director-intl';

/** 剧本全文入口:分场剧本 / 上传原文 两页 + 剧本确认门的「查看剧本全文」。 */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const scene = (id: string, description: string): DirectorScene => ({
  id,
  order: id,
  description,
  shots: [],
});

const SCENES = [
  scene('s1', '【第一场·起】地点：便利店。台词：林晚：“三年了……”'),
  scene('s2', '   '),
  scene('s3', '【第三场·转】地点：站台。陈默：“我回来了。”'),
];

function stubPlan(fullText: string | null) {
  const fetchMock = vi.fn(async () =>
    Response.json(
      fullText === null
        ? { success: false, error: { code: 'not_found', message: 'x' } }
        : { success: true, data: { fullText } }
    )
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('DirectorScriptDialog', () => {
  it('lists every scene in full, numbered by board order', () => {
    stubPlan(null);
    renderDirector(
      <DirectorScriptDialog
        open
        onOpenChange={() => {}}
        title="雨夜车站"
        scenes={SCENES}
        projectId="dpr_1"
      />
    );
    expect(screen.getByText(SCENES[0].description)).toBeTruthy();
    expect(screen.getByText(SCENES[2].description)).toBeTruthy();
    expect(screen.getByText('第 3 场')).toBeTruthy();
    expect(screen.queryByText('第 2 场')).toBeNull();
    expect(screen.getByText(/共 2 场/)).toBeTruthy();
  });

  it('adds an 上传原文 tab when the project has an uploaded script', async () => {
    const fetchMock = stubPlan('第一章\n林晚站在雨里。');
    renderDirector(
      <DirectorScriptDialog
        open
        onOpenChange={() => {}}
        title="雨夜车站"
        scenes={SCENES}
        projectId="dpr_1"
      />
    );
    expect(fetchMock).toHaveBeenCalledWith('/api/director/projects/dpr_1/plan');
    const tab = await screen.findByRole('tab', { name: '上传原文' });
    fireEvent.click(tab);
    expect(screen.getByText(/林晚站在雨里/)).toBeTruthy();
    expect(screen.queryByText(SCENES[0].description)).toBeNull();
  });

  it('opens on the original text when no scenes are written yet', async () => {
    stubPlan('原文全文');
    renderDirector(
      <DirectorScriptDialog
        open
        onOpenChange={() => {}}
        title=""
        scenes={[]}
        projectId="dpr_1"
      />
    );
    expect(await screen.findByText('原文全文')).toBeTruthy();
  });

  it('has no tabs without an uploaded script', async () => {
    const fetchMock = stubPlan(null);
    renderDirector(
      <DirectorScriptDialog
        open
        onOpenChange={() => {}}
        title=""
        scenes={SCENES}
        projectId="dpr_1"
      />
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByRole('tab')).toBeNull();
  });
});

describe('剧本确认门的「查看剧本全文」', () => {
  let seq = 0;
  const ev = (kind: string, payload: unknown) => {
    seq += 1;
    return {
      id: `e${seq}`,
      seq,
      messageId: 'm1',
      kind,
      payload,
      rendered: true,
      createdAt: 1000 + seq * 1000,
    };
  };
  const choice = (askId: string) =>
    ev('ui_block', {
      blockType: 'choice',
      askId,
      question: `${askId} 您看满意吗？`,
      options: ['满意，请继续', '我要修改'],
    });
  const agentOf = (events: unknown[]) =>
    ({
      events,
      sending: false,
      session: null,
      answer: vi.fn(),
      send: vi.fn(),
    }) as any;

  it('only the gate raised during the script stage gets the button', () => {
    const onOpenScript = vi.fn();
    renderDirector(
      <DirectorChatMessages
        brief=""
        agent={agentOf([
          ev('agent_progress', { stage: 'script' }),
          choice('ask-script'),
          ev('agent_progress', { stage: 'characters' }),
          choice('ask-cast'),
        ])}
        onOpenScript={onOpenScript}
      />
    );
    const buttons = screen.getAllByRole('button', { name: '查看剧本全文' });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onOpenScript).toHaveBeenCalledTimes(1);
  });

  it('no button when the shell does not wire the dialog', () => {
    renderDirector(
      <DirectorChatMessages
        brief=""
        agent={agentOf([
          ev('agent_progress', { stage: 'script' }),
          choice('ask-script'),
        ])}
      />
    );
    expect(screen.queryByRole('button', { name: '查看剧本全文' })).toBeNull();
  });
});
