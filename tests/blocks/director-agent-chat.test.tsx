// @vitest-environment happy-dom
/**
 * M6 群聊 UI(ADR 0010 §7):agentStep 执行详情卡 / agent_joined 系统消息 /
 * spend_confirm_gate 扣费确认卡 / 流水线进度条。
 *
 * 集成段直接渲染 DirectorChatMessages:四种渲染全部由事件日志推导
 * (itemsFromEvents / pipelineStage),所以「快照轮询恢复后重放同一批事件」
 * 与实时路径是同一条代码 —— 这里喂一组事件即同时覆盖重放路径。
 */
import React from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DirectorAgentPipeline } from '@/shared/blocks/director/director-agent-pipeline';
import {
  DirectorAgentJoinedLine,
  DirectorAgentStepCard,
} from '@/shared/blocks/director/director-agent-step-card';
import { DirectorChatMessages } from '@/shared/blocks/director/director-chat';
import {
  DirectorSpendConfirmCard,
  SPEND_GATE_CONFIRM_ACTION,
  SPEND_GATE_DISMISS_ACTION,
} from '@/shared/blocks/director/director-spend-confirm-card';
import type { AgentSpendConfirmGateBlock } from '@/shared/contracts/agent-chat';

import { renderDirector } from '../helpers/director-intl';

afterEach(cleanup);

const spendBlock: AgentSpendConfirmGateBlock = {
  blockType: 'spend_confirm_gate',
  askId: 'ask-1',
  kind: 'spend',
  items: [
    {
      label: '角色定妆',
      tool: 'create_anchors',
      canonicalModelId: 'seedream/4.5',
      units: 3,
      credits: 150,
    },
    { label: '首镜渲染', tool: 'generate_image', units: 2, credits: 80 },
  ],
  totalCredits: 230,
  quoteId: 'quote-1',
  note: '角色定妆 × 3 + 首镜渲染 × 2',
  task: '角色图',
  mediaTypes: ['image'],
};

describe('DirectorAgentStepCard(执行详情卡)', () => {
  it('renders avatar, role name and elapsed time only', () => {
    renderDirector(
      <DirectorAgentStepCard
        agent="art_director"
        elapsedMs={24_000}
        error={null}
      />
    );
    expect(screen.getByText('艺术总监')).toBeTruthy();
    expect(screen.getByText('用时 24 秒')).toBeTruthy();
  });

  it('falls back to first-letter avatar and raw id for unknown roles', () => {
    renderDirector(
      <DirectorAgentStepCard
        agent="mystery_agent"
        elapsedMs={1000}
        error={null}
      />
    );
    expect(screen.getByText('mystery_agent')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'mystery_agent' }).textContent).toBe(
      'm'
    );
  });

  it('shows running state before the end event, and error on failure', () => {
    const { unmount } = renderDirector(
      <DirectorAgentStepCard
        agent="storyboard_artist"
        elapsedMs={null}
        error={null}
      />
    );
    expect(screen.getByText('执行中')).toBeTruthy();
    unmount();
    renderDirector(
      <DirectorAgentStepCard
        agent="storyboard_artist"
        elapsedMs={3000}
        error="渲染失败"
      />
    );
    expect(screen.getByText('出错')).toBeTruthy();
    expect(screen.getByText('渲染失败')).toBeTruthy();
  });

  it('formats elapsed like the observed card (秒 / 分 秒) and in English', () => {
    renderDirector(
      <DirectorAgentStepCard
        agent="art_director"
        elapsedMs={159_000}
        error={null}
      />
    );
    expect(screen.getByText('用时 2 分 39 秒')).toBeTruthy();
    cleanup();
    renderDirector(
      <DirectorAgentStepCard
        agent="art_director"
        elapsedMs={24_000}
        error={null}
      />,
      'en'
    );
    expect(screen.getByText('Art Director')).toBeTruthy();
    expect(screen.getByText('Took 24s')).toBeTruthy();
  });
});

describe('DirectorAgentJoinedLine(邀请入群系统消息)', () => {
  it('renders "@邀请者 邀请 @角色 加入了群聊"', () => {
    renderDirector(
      <DirectorAgentJoinedLine
        agent="character_designer"
        invitedBy="art_director"
      />
    );
    expect(
      screen.getByText('@艺术总监 邀请 @角色设计师 加入了群聊')
    ).toBeTruthy();
  });

  it('renders the opener join without an inviter (supervisor 自动在群)', () => {
    renderDirector(
      <DirectorAgentJoinedLine agent="supervisor" invitedBy={null} />
    );
    expect(screen.getByText('@总导演 加入了群聊')).toBeTruthy();
  });
});

describe('DirectorSpendConfirmCard(spend_confirm_gate)', () => {
  it('uses the card copy: task title, numbered items, total, warning, per-type checkbox', () => {
    renderDirector(
      <DirectorSpendConfirmCard
        block={spendBlock}
        answered={false}
        busy={false}
        onAnswer={() => {}}
      />
    );
    expect(screen.getByText('请确认以下角色图生成：')).toBeTruthy();
    expect(screen.getByText('1. 角色定妆')).toBeTruthy();
    expect(screen.getByText('2. 首镜渲染')).toBeTruthy();
    expect(
      screen.getByText('确认后立即开始，中途无法取消。')
    ).toBeTruthy();
    expect(screen.getByText('预计消耗 230 积分')).toBeTruthy();
    expect(
      screen.getByText('此工作区内的图片生成不再询问。')
    ).toBeTruthy();
    expect(
      screen.getByText('高消耗或无法预估积分的任务仍会询问。')
    ).toBeTruthy();
    expect(screen.queryByText(/seedream/)).toBeNull();
  });

  it('video cards with a storyboard spec name model · resolution · aspect in the title (设计稿)', () => {
    renderDirector(
      <DirectorSpendConfirmCard
        block={{
          ...spendBlock,
          task: '分镜视频',
          mediaTypes: ['video'],
          videoSpec: {
            model: 'Seedance 2.5',
            resolution: '480p',
            aspectRatio: '16:9',
          },
        }}
        answered={false}
        busy={false}
        onAnswer={() => {}}
      />
    );
    expect(
      screen.getByText(
        '将使用 Seedance 2.5 · 480p · 画幅 16:9 生成以下分镜视频，是否继续？'
      )
    ).toBeTruthy();
    expect(screen.queryByText(/请确认以下/)).toBeNull();
  });

  it('shows the unestimable variant without a total', () => {
    renderDirector(
      <DirectorSpendConfirmCard
        block={{ ...spendBlock, estimable: false, mediaTypes: ['audio'] }}
        answered={false}
        busy={false}
        onAnswer={() => {}}
      />
    );
    expect(screen.getByText('暂时无法预估积分')).toBeTruthy();
    expect(screen.queryByText(/预计消耗/)).toBeNull();
    expect(screen.getByText(/此工作区内的音频生成/)).toBeTruthy();
  });

  it('production-run cards have no no-reminder checkbox', () => {
    renderDirector(
      <DirectorSpendConfirmCard
        block={{ ...spendBlock, kind: 'production_run', mediaTypes: undefined }}
        answered={false}
        busy={false}
        onAnswer={() => {}}
      />
    );
    expect(screen.getByText('请确认以下制作生成：')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('confirm submits the structured triple via onAnswer (confirm_spend + quote id)', () => {
    const onAnswer = vi.fn();
    renderDirector(
      <DirectorSpendConfirmCard
        block={spendBlock}
        answered={false}
        busy={false}
        onAnswer={onAnswer}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    const submission = onAnswer.mock.calls[0][0];
    expect(submission.resumePayload.action).toBe(SPEND_GATE_CONFIRM_ACTION);
    expect(submission.resumePayload.values).toMatchObject({
      kind: 'spend',
      quote: 'quote-1',
      auto_confirm: 'false',
    });
    expect(submission.displayText).toBe('已确认生成');
  });

  it('the auto-confirm checkbox flips auto_confirm in the submission', () => {
    const onAnswer = vi.fn();
    renderDirector(
      <DirectorSpendConfirmCard
        block={spendBlock}
        answered={false}
        busy={false}
        onAnswer={onAnswer}
      />
    );
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(onAnswer.mock.calls[0][0].resumePayload.values.auto_confirm).toBe(
      'true'
    );
  });

  it('dismiss submits dismiss_spend', () => {
    const onAnswer = vi.fn();
    renderDirector(
      <DirectorSpendConfirmCard
        block={spendBlock}
        answered={false}
        busy={false}
        onAnswer={onAnswer}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '暂不' }));
    expect(onAnswer.mock.calls[0][0].resumePayload.action).toBe(
      SPEND_GATE_DISMISS_ACTION
    );
  });

  it('answered cards keep the task list but drop the buttons', () => {
    renderDirector(
      <DirectorSpendConfirmCard
        block={spendBlock}
        answered
        busy={false}
        onAnswer={() => {}}
      />
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('请确认以下角色图生成：')).toBeTruthy();
  });
});

describe('DirectorAgentPipeline(流水线进度条)', () => {
  it('renders all stages in contract order and marks the current one', () => {
    renderDirector(<DirectorAgentPipeline stage="characters" />);
    const list = screen.getByRole('list', { name: '制作流水线进度' });
    const labels = Array.from(list.querySelectorAll('li')).map(
      (li) => li.textContent
    );
    expect(labels).toEqual(['总览', '剧本', '角色', '场景', '分镜']);
    const current = list.querySelector('[aria-current="step"]');
    expect(current?.textContent).toBe('角色');
  });
});

describe('DirectorChatMessages 集成(事件 → 群聊渲染 = 重放路径)', () => {
  let seq = 0;
  const ev = (kind: string, payload: unknown, createdAt?: number) => {
    seq += 1;
    return {
      id: `e${seq}`,
      seq,
      messageId: 'm1',
      kind,
      payload,
      rendered: true,
      createdAt: createdAt ?? 1000 + seq * 1000,
    };
  };

  const events = [
    ev('user_message', { text: '帮我做一部短片' }),
    ev('status', {
      system: 'agent_joined',
      agent: 'supervisor',
      invitedBy: null,
    }),
    ev('status', {
      system: 'agent_joined',
      agent: 'character_designer',
      invitedBy: 'art_director',
    }),
    ev('agent_progress', { stage: 'characters' }),
    ev(
      'subagent_start',
      {
        parentToolCallId: 'p1',
        subagentName: 'art_director',
        runLabel: '敲定风格与画幅',
        runId: 'r1',
      },
      100_000
    ),
    ev('subagent_end', { parentToolCallId: 'p1', runId: 'r1' }, 124_000),
    ev('ui_block', spendBlock),
  ];

  function renderChat(answer = vi.fn()) {
    const agent = {
      events,
      sending: false,
      session: null,
      answer,
      send: vi.fn(),
      resumeGate: vi.fn(),
    } as any;
    renderDirector(<DirectorChatMessages brief="" agent={agent} />);
    return agent;
  }

  it('renders specialist speech and plain-language tool lines; card tools stay silent', () => {
    const turn = [
      ev('subagent_start', {
        parentToolCallId: 'p9',
        subagentName: 'scene_designer',
        runId: 'r9',
      }),
      ev('subagent_text', {
        parentToolCallId: 'p9',
        text: '场景主图你满意，太好了～接下来我会为两个场景补齐多视图。',
      }),
      ev('subagent_tool_start', {
        parentToolCallId: 'p9',
        tool: 'create_anchors',
        progress: { title: '为 2 个场景生成多视图' },
      }),
      ev('subagent_tool_start', {
        parentToolCallId: 'p9',
        tool: 'ask_choice',
        progress: { title: 'should not show' },
      }),
      ev('ui_block', {
        blockType: 'choice',
        askId: 'ask-9',
        question: '是否需要为这个短片设计道具？',
        options: ['生成道具', '暂不生成道具，继续分镜设计'],
      }),
      ev('subagent_end', { parentToolCallId: 'p9', runId: 'r9' }),
    ];
    const agent = {
      events: turn,
      sending: false,
      session: null,
      answer: vi.fn(),
      send: vi.fn(),
      resumeGate: vi.fn(),
    } as any;
    renderDirector(<DirectorChatMessages brief="" agent={agent} />);
    expect(
      screen.getByText(
        '场景主图你满意，太好了～接下来我会为两个场景补齐多视图。'
      )
    ).toBeTruthy();
    // StepGroup 折叠行 + 展开清单各一份
    expect(screen.getAllByText('为 2 个场景生成多视图').length).toBeGreaterThan(
      0
    );
    expect(screen.queryByText('should not show')).toBeNull();
    expect(
      screen.getByRole('button', { name: '暂不生成道具，继续分镜设计' })
    ).toBeTruthy();
  });

  it('aggregates subagent_start/end pairs into an elapsed step card', () => {
    renderChat();
    expect(screen.getByText('艺术总监')).toBeTruthy();
    // 派活原文是给 specialist 的内部指令,不给用户看
    expect(screen.queryByText('敲定风格与画幅')).toBeNull();
    // 124_000 - 100_000 = 24s,回填自事件时间戳
    expect(screen.getByText('用时 24 秒')).toBeTruthy();
  });

  it('renders agent_joined status payloads as system lines', () => {
    renderChat();
    expect(screen.getByText('@总导演 加入了群聊')).toBeTruthy();
    expect(
      screen.getByText('@艺术总监 邀请 @角色设计师 加入了群聊')
    ).toBeTruthy();
  });

  it('renders the spend_confirm_gate block through DIRECTOR_UI_BLOCKS and answers via ctx.onAnswer', async () => {
    const answer = vi.fn();
    renderChat(answer);
    expect(
      screen.getByText('确认后立即开始，中途无法取消。')
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(answer).toHaveBeenCalledTimes(1);
    const [askId, submission] = answer.mock.calls[0];
    expect(askId).toBe('ask-1');
    expect(submission.resumePayload.action).toBe(SPEND_GATE_CONFIRM_ACTION);
    expect(submission.resumePayload.values.quote).toBe('quote-1');
  });

  it('does not duplicate the pipeline bar when agent step cards are present', () => {
    renderChat();
    expect(screen.getByText('用时 24 秒')).toBeTruthy();
    expect(screen.queryByRole('list', { name: '制作流水线进度' })).toBeNull();
  });

  it('renders nothing pipeline-related for legacy sessions (no agent_progress)', () => {
    const legacy = {
      events: [ev('user_message', { text: 'hi' })],
      sending: false,
      session: null,
      answer: vi.fn(),
      send: vi.fn(),
    } as any;
    renderDirector(<DirectorChatMessages brief="" agent={legacy} />);
    expect(screen.queryByRole('list', { name: '制作流水线进度' })).toBeNull();
  });
});
