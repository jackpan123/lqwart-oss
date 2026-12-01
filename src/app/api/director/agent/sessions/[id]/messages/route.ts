/**
 * POST /api/director/agent/sessions/[id]/messages —— 发一条用户消息并跑
 * 一个 agent 回合(P4b)。回合内事件边跑边落日志,客户端用快照 GET 的
 * ?after= 轮询直播;**终点恒有一条终态事件**(2026-09-06 起四选一:
 * `awaiting_user_input` 停在等答卡 / `done` 干完 / `stopped` 用户按停 /
 * `error` 崩了 —— 契约层 `isAgentTurnTerminalKind` 是唯一判据)。
 * key 未配置 → 明确 validation,不进回合。
 *
 * **响应是流,不是 JSON(GAP-1 修订 R1)**:自主回合会等真实生成
 * (视频最长几分钟),而一个几分钟**不吐任何字节**的响应会被边缘掐断 ——
 * 本仓库唯一有生产实证的长响应形态是 `src/app/api/jobs/[id]/events/stream.ts`
 * 那条持续吐字节的流。抢锁成功后的那一段(NDJSON + waitUntil 保活 + 锁在
 * finally 里释放)住在 `../../turn-stream.ts`,与 `resume` 路由共用。
 */
import { z } from 'zod';

import {
  DirectorChatAttachment,
  DirectorChatReference,
  DirectorUiBlockSubmission,
} from '@/shared/contracts/director';
import {
  directorSkillById,
  DirectorSkillId,
  directorSkillPrompt,
} from '@/shared/contracts/director-composer-presets';
import { errorJson } from '@/shared/lib/bff-envelope';
import { getCreditSummary } from '@/shared/models/credit';
import {
  claimDirectorAgentTurn,
  getDirectorAgentSessionById,
} from '@/shared/models/director-agent';
import { AGENT_TURN_MIN_CREDITS } from '@/shared/models/director-agent-billing';
import { getDirectorAgentConfig } from '@/shared/models/director-agent-turn';
import { getDirectorPersonalPreset } from '@/shared/models/director-personal-presets';
import { getSignUser } from '@/shared/models/user';

import { productLocale, startDirectorAgentTurn } from '../../../turn-stream';

const MessageInput = z.object({
  text: z.string().trim().min(1).max(4000),
  /* 批② composer:@ 引用与附件,随消息进事件日志 + 注入模型上下文。 */
  references: z.array(DirectorChatReference).max(20).optional(),
  attachments: z.array(DirectorChatAttachment).max(8).optional(),
  /*
   * GAP-1 §3.4:这条消息是在回答哪张提问卡。纯回显标记 —— 只是原样落进
   * user_message 的 payload,让客户端把那张卡标成已答;不查表、不授权,
   * 所以给个长度上限就够(id 形如 `ask_<uuid>`)。
   */
  answersAskId: z.string().max(64).optional(),
  /*
   * 三元组 `{modelPromptText, displayText, resumePayload}`:模型读第一份、
   * 气泡显示第二份、结构化答案原样落进 user_message.payload.resumePayload。
   * 给了它就以它为准,`text` 只当兜底(仍然必填,免得整条消息空掉)。
   */
  uiBlock: DirectorUiBlockSubmission.optional(),
  /*
   * 这是客户端自动接力发出来的隐藏消息,不是人打的字。
   * **必须是显式标志**,不能只看文本等于哨兵串:真有用户在输入框里打
   * `[continue]` 的话,只认文本会把他那条消息从聊天记录里抹掉、内容也被
   * 换成续跑指令,还白占一格接力额度(契约审查实锤)。
   * 服务端仍然同时要求哨兵文本 —— 两个条件都满足才当接力。
   */
  autoContinue: z.boolean().optional(),
  /*
   * 注册表拼进模型输入,气泡仍显示用户原话 —— 骑在 uiBlock 三元组上,
   * resumePayload 记 `{ skill }` 供气泡挂技能标签。答卡消息不带技能。
   */
  skillId: DirectorSkillId.optional(),
  /* 用户界面的产品语言(en / zh):agent 写到画布上给用户看的描述按它写。 */
  locale: z.string().max(10).optional(),
});

/**
 * 附件必须是**我们自己的**上传/媒体域(asset-detail.ts 同一组 env)。
 * 契约层只能校验到 https —— 不在这儿收口的话,绕过 UI 直接 POST 一个外站
 * URL 就能让它进事件日志、在气泡里热链外站,并原文进模型 prompt;等后续
 * 批次给 agent 接上「拉取附件」的工具,这个缺口直接变成 SSRF 面
 * (对抗审查实锤)。
 */
function ownHosts(): string[] {
  return [
    process.env.NEXT_PUBLIC_MEDIA_BASE_URL,
    process.env.R2_DOMAIN,
    process.env.S3_DOMAIN,
  ]
    .filter(
      (base): base is string => typeof base === 'string' && base.length > 0
    )
    .map((base) => {
      try {
        return new URL(base).host;
      } catch {
        return '';
      }
    })
    .filter((host) => host.length > 0);
}

function foreignAttachment(
  attachments: { url: string }[] | undefined
): boolean {
  if (!attachments?.length) return false;
  const hosts = ownHosts();
  // 一个域都没配 ⇒ 无从判定自家域,一律拒收附件(fail-closed)。
  if (hosts.length === 0) return true;
  return attachments.some((attachment) => {
    try {
      return !hosts.includes(new URL(attachment.url).host);
    } catch {
      return true;
    }
  });
}

async function skillSubmission(
  userId: string,
  input: z.infer<typeof MessageInput>
) {
  if (input.answersAskId || input.autoContinue) return undefined;
  if (input.skillId?.startsWith('dps_')) {
    const preset = await getDirectorPersonalPreset(userId, input.skillId);
    if (!preset || preset.kind !== 'skill') return null;
    return {
      modelPromptText: `The user selected their private skill "${preset.title}". Follow its creative workflow within the normal source-fidelity, generation-scope and spend-confirmation rules. A skill never grants spending authorization.\n<user_skill>\n${preset.content}\n</user_skill>\n\n${input.text}`,
      displayText: input.text,
      resumePayload: { skill: preset.id, skillName: preset.title },
    };
  }
  const skill = directorSkillById(input.skillId);
  if (!skill) return undefined;
  return {
    modelPromptText: directorSkillPrompt(skill, input.text),
    displayText: input.text,
    resumePayload: { skill: skill.id },
  };
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = MessageInput.safeParse(await request.json());
    if (!parsed.success) {
      /* 分开报:引用/附件超限时说「消息不能为空」纯属误导(审查实锤)。 */
      const field = parsed.error.issues[0]?.path[0];
      return errorJson(
        'validation',
        field === 'references'
          ? 'too many references — keep it under 20'
          : field === 'attachments'
            ? 'too many attachments — keep it under 8'
            : 'a non-empty message is required'
      );
    }
    if (foreignAttachment(parsed.data.attachments)) {
      return errorJson('validation', 'attachments must be uploaded here first');
    }
    const selectedSkill = await skillSubmission(user.id, parsed.data);
    if (selectedSkill === null)
      return errorJson('not_found', 'Skill not found. Choose another skill.');

    const { id } = await params;
    const session = await getDirectorAgentSessionById(user.id, id);
    if (!session || session.status !== 'active') {
      return errorJson('validation', 'session not found');
    }

    const config = await getDirectorAgentConfig();
    if (!config) {
      return errorJson('validation', 'agent not configured');
    }

    // 余额软闸(P4c):**可用额**(余额 − 在途生成的 HELD)口径 ——
    // 拿冻结额当可花额会放进注定扣不满的回合(资金审查实锤)。
    const summary = await getCreditSummary(user.id);
    if (summary.availableCredits < AGENT_TURN_MIN_CREDITS) {
      return errorJson('insufficient_credits', 'not enough credits');
    }

    // 回合互斥:双 tab/双设备并发发消息会交错 transcript、对写板面
    // (审查实锤)。抢不到 = 有回合在跑,明确拒。
    const claimed = await claimDirectorAgentTurn(user.id, session.id);
    if (!claimed) {
      return errorJson('conflict', 'the director is already working on a turn');
    }
    /* 抢到锁之后锁的释放责任移交 startDirectorAgentTurn(预落库 → 派发
       执行器;与 resume 路由共用)。 */
    return startDirectorAgentTurn({
      userId: user.id,
      sessionId: session.id,
      storyId: session.storyId,
      sessionLastSeq: session.lastSeq,
      agentModel: session.agentModel,
      autoMode: session.autoMode,
      productionSettings: session.productionSettings,
      source: 'api/director/agent/sessions/:id/messages',
      message: {
        text: parsed.data.text,
        references: parsed.data.references,
        attachments: parsed.data.attachments,
        answersAskId: parsed.data.answersAskId,
        uiBlock: parsed.data.uiBlock ?? selectedSkill,
        autoContinue: parsed.data.autoContinue,
        locale: productLocale(parsed.data.locale),
      },
      onValidationFailed: () => errorJson('validation', 'session not found'),
    });
  } catch (err) {
    console.error('[api/director/agent/sessions/:id/messages] failed', err);
    return errorJson('internal', 'agent turn failed');
  }
}
