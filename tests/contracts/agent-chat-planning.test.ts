/**
 * M1 契约测试(ADR 0010 规划层):
 * ① `spend_confirm_gate` 块 round-trip + 注册进 DirectorUiBlock 分发;
 * ② `AGENT_ROLES` 名册与 `PipelineStage` 词表;
 * ③ `status` / `agent_progress` payload 扩展 —— **不加新 event kind**,
 *    词表钉在 19 个 kind 上,防止有人把 agent_joined 做成 kind。
 */
import { describe, expect, it } from 'vitest';

import {
  AGENT_EVENT_KINDS,
  AGENT_PIPELINE_STAGES,
  AgentJoinedStatusPayload,
  AgentPipelineStage,
  AgentProgressPayload,
  AgentSpendConfirmGateBlock,
  AgentStatusPayload,
} from '@/shared/contracts/agent-chat';
import {
  AGENT_ROLE_IDS,
  AGENT_ROLES,
  agentRoleById,
  AgentRoleId,
  DirectorAgentJoinedStatusPayload,
  parseDirectorUiBlock,
} from '@/shared/contracts/director';

describe('spend_confirm_gate 块', () => {
  const sample = {
    blockType: 'spend_confirm_gate',
    askId: 'ask-1',
    kind: 'spend',
    items: [
      {
        label: '角色定妆 × 3',
        tool: 'generate_image',
        canonicalModelId: 'stub-pixel',
        units: 3,
        credits: 90,
      },
      { label: '导出成片', tool: 'export_video', units: 1, credits: 40 },
    ],
    totalCredits: 130,
    quoteId: 'quote-1',
    note: '角色定妆 × 3 + 导出',
  };

  it('收下典型载荷并冻结形状', () => {
    const parsed = AgentSpendConfirmGateBlock.safeParse(sample);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.kind).toBe('spend');
      expect(parsed.data.items).toHaveLength(2);
    }
  });

  it('production_run 形态同样合法;坏 kind / 空 items 被拒', () => {
    expect(
      AgentSpendConfirmGateBlock.safeParse({
        ...sample,
        kind: 'production_run',
      }).success
    ).toBe(true);
    expect(
      AgentSpendConfirmGateBlock.safeParse({ ...sample, kind: 'free' }).success
    ).toBe(false);
    expect(
      AgentSpendConfirmGateBlock.safeParse({ ...sample, items: [] }).success
    ).toBe(false);
    expect(
      AgentSpendConfirmGateBlock.safeParse({ ...sample, askId: '' }).success
    ).toBe(false);
  });

  it('注册进 DirectorUiBlock 分发(parseDirectorUiBlock 认得出)', () => {
    const block = parseDirectorUiBlock(sample);
    expect(block?.blockType).toBe('spend_confirm_gate');
    if (block?.blockType === 'spend_confirm_gate') {
      expect(block.askId).toBe('ask-1');
    }
  });

  it('「暂时无法准确预估」变体:estimable:false 合法,缺省视为可预估', () => {
    const noEstimate = AgentSpendConfirmGateBlock.safeParse({
      ...sample,
      estimable: false,
      note: '背景音乐',
    });
    expect(noEstimate.success).toBe(true);
    if (noEstimate.success) {
      expect(noEstimate.data.estimable).toBe(false);
      /* items/totalCredits 仍随行(内部口径),渲染端按 estimable 切形态。 */
      expect(noEstimate.data.totalCredits).toBe(130);
    }
    const defaulted = AgentSpendConfirmGateBlock.safeParse(sample);
    expect(defaulted.success && defaulted.data.estimable).not.toBe(false);
  });
});

describe('AGENT_ROLES 名册', () => {
  it('supervisor + 七个名册 id(六对话 specialist + editor 保留项),id 唯一且与 zod 词表一致', () => {
    expect(AGENT_ROLES).toHaveLength(8);
    expect(AGENT_ROLES[0]?.id).toBe('supervisor');
    const ids = AGENT_ROLES.map((role) => role.id);
    expect(new Set(ids).size).toBe(8);
    expect([...ids].sort()).toEqual([...AGENT_ROLE_IDS].sort());
    for (const role of AGENT_ROLES) {
      expect(AgentRoleId.safeParse(role.id).success).toBe(true);
      expect(role.name.length).toBeGreaterThan(0);
      expect(role.avatar).toBe(`/imgs/agents/${role.id}.png`);
      expect(role.description.length).toBeGreaterThan(0);
    }
  });

  it('实测口径:分镜师取代动画师;editor 保留但非对话 agent', () => {
    expect(agentRoleById('storyboard_artist')?.name).toBe('分镜师');
    expect(agentRoleById('animator')).toBeUndefined();
    /* 实测出场的音效总监(官方叫音效师)。 */
    expect(agentRoleById('sound_designer')?.name).toBe('音效总监');
    /* editor 保留在名册(历史事件/工具归属展示),但描述注明非对话 agent。 */
    expect(agentRoleById('editor')?.description).toContain('不是对话 agent');
  });

  it('agentRoleById 命中与落空', () => {
    expect(agentRoleById('screenwriter')?.name).toBe('编剧');
    expect(agentRoleById('nobody')).toBeUndefined();
  });
});

describe('PipelineStage 词表', () => {
  it('五个阶段,顺序即流水线顺序(2026-10-17 会员态实测:无剪辑/音效段)', () => {
    expect(AGENT_PIPELINE_STAGES).toEqual([
      'overview',
      'script',
      'characters',
      'scenes',
      'storyboard',
    ]);
    for (const stage of AGENT_PIPELINE_STAGES) {
      expect(AgentPipelineStage.safeParse(stage).success).toBe(true);
    }
    expect(AgentPipelineStage.safeParse('render').success).toBe(false);
    /* 合成成片后无剪辑段;旧推断的 shots/sound/edit 均不在词表。 */
    expect(AgentPipelineStage.safeParse('edit').success).toBe(false);
    expect(AgentPipelineStage.safeParse('shots').success).toBe(false);
    expect(AgentPipelineStage.safeParse('sound').success).toBe(false);
  });
});

describe('status / agent_progress payload 扩展', () => {
  it('status 旧形态 {title, error?} 照常通过(读面回归)', () => {
    expect(
      AgentStatusPayload.safeParse({ title: 'Preparing your production…' })
        .success
    ).toBe(true);
    expect(
      AgentStatusPayload.safeParse({ title: 'Stopped.', error: false }).success
    ).toBe(true);
  });

  it('status 新形态 agent_joined;Director 收窄版只收名册 id', () => {
    const joined = {
      system: 'agent_joined',
      agent: 'character_designer',
      invitedBy: 'art_director',
    };
    expect(AgentStatusPayload.safeParse(joined).success).toBe(true);
    expect(AgentJoinedStatusPayload.safeParse(joined).success).toBe(true);
    expect(DirectorAgentJoinedStatusPayload.safeParse(joined).success).toBe(
      true
    );
    /* supervisor 开场自动在群:invitedBy 为 null。 */
    expect(
      DirectorAgentJoinedStatusPayload.safeParse({
        system: 'agent_joined',
        agent: 'supervisor',
        invitedBy: null,
      }).success
    ).toBe(true);
    /* 名册外的 id 在 Director 收窄版被拒,域无关版只收口形状。 */
    expect(
      DirectorAgentJoinedStatusPayload.safeParse({
        ...joined,
        agent: 'nobody',
      }).success
    ).toBe(false);
  });

  it('agent_progress 只认五阶段', () => {
    expect(
      AgentProgressPayload.safeParse({ stage: 'characters' }).success
    ).toBe(true);
    expect(
      AgentProgressPayload.safeParse({ stage: 'storyboard' }).success
    ).toBe(true);
    expect(AgentProgressPayload.safeParse({ stage: 'dubbing' }).success).toBe(
      false
    );
    expect(AgentProgressPayload.safeParse({}).success).toBe(false);
  });
});

describe('事件 kind 词表纪律(ADR 0010:不加新 kind)', () => {
  it('词表钉死在 19 个;agent_joined / spend_confirm_gate 不是 kind', () => {
    expect(AGENT_EVENT_KINDS).toHaveLength(19);
    expect(AGENT_EVENT_KINDS).not.toContain('agent_joined');
    expect(AGENT_EVENT_KINDS).not.toContain('spend_confirm_gate');
    /* 新形态全部骑在既有 kind 上。 */
    expect(AGENT_EVENT_KINDS).toContain('status');
    expect(AGENT_EVENT_KINDS).toContain('agent_progress');
    expect(AGENT_EVENT_KINDS).toContain('ui_block');
  });
});
