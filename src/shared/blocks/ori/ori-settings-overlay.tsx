'use client';

/**
 * 「Change settings」的表单面板宿主(批⑦ create-image,批⑩ 扩到六面):盖在
 * 聊天列上的该工具表单。
 *
 * 的表单面板覆盖 —— 与该工具自己的 /suite 工作台左栏**同一张表单**(图片面是
 * 模式 tab / Model 行 / Describe your image / Output / Quality / 底部 `Generate
 * ✦N`;视频面是 Mode 卡 / Model / 描述 / Camera / Audio 开关 / Output / 时长 /
 * 数量步进;音频三面各自那张),右上 ✕ 关回聊天。表单本体是各工作台左栏抽出
 * 来的面板(`CreationFormPanel` / `VideoFormPanel` / `MusicFormPanel` /
 * `VoiceOverFormPanel` / `SoundEffectFormPanel`),按 tool 从
 * `ori-settings-panels.tsx` 的注册表取;这里只做三件事:
 *
 * 1. 挂载时 `GET …/proposals/[id]` 拿提案的表单值与模型,喂给面板水合;
 * 2. 面板交出提交体后 **不直打 `/api/forms/creations`**(那会绕开
 *    confirmOriProposal 的三道资金闸),而是 `PATCH …/proposals/[id]`(服务端
 *    重 safeParse + 重定价 + 重发一张同 proposalId 的确认卡;body
 *    `{ formId?, input }` 对所有工具同形,服务端只允许同工具及视频起始帧模式切换)
 *    → 拿新卡上的价立刻走既有的 confirm —— 两步任一失败都 toast 服务端原话、
 *    面板保持打开;
 * 3. 全成功后把 jobId / 回执文本交给壳:壳关面板、发 `Create with changes`
 *    那条回执气泡、把这一单报进右栏在途表。
 *
 * GET 期间面板还没法挂(没有 initialInput),顶栏那行 h2 工具名 + ✕ 由骨架
 * (`OriSettingsFrame`)先画着,免得用户点了钮面对一块空黑;面板块点开才装,
 * 装块期间同一骨架续着;面板挂上后由它自己接管顶栏(它带 onClose)。
 */
import { useEffect, useState, type ReactElement } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';

import { useAppContext } from '@/shared/contexts/app';
import {
  OriGenerationSummaryBlock,
  OriProposalDetail,
  type OriConfirmInput,
  type OriGenerationMediaType,
  type OriProposalPatchInput,
} from '@/shared/contracts/ori';

import {
  hasOriSettingsPanel,
  OriSettingsFrame,
  OriSettingsPanel,
  oriSettingsPanelLabel,
  type OriSettingsCatalogs,
  type OriSettingsPanelSubmit,
  type OriSettingsPanelTool,
} from './ori-settings-panels';

const RESUME_TEXT = 'Create with changes';

const DetailEnvelope = z.object({
  success: z.literal(true),
  data: OriProposalDetail,
});

const PatchEnvelope = z.object({
  success: z.literal(true),
  data: z.object({ block: OriGenerationSummaryBlock }),
});

const ConfirmEnvelope = z.object({
  success: z.literal(true),
  data: z.object({
    jobId: z.string().min(1),
    credits: z.number().int().nonnegative().optional(),
  }),
});

/** 失败信封收得很松:只要服务端原话,认不出就用兜底句。 */
const ErrorEnvelope = z.object({
  success: z.literal(false),
  error: z
    .object({
      code: z.string().optional(),
      message: z.string().optional(),
    })
    .optional(),
});

function errorMessageOf(payload: unknown, fallback: string): string {
  const parsed = ErrorEnvelope.safeParse(payload);
  const message = parsed.success ? parsed.data.error?.message : undefined;
  return typeof message === 'string' && message.trim().length > 0
    ? message
    : fallback;
}

export interface OriSettingsSubmitted {
  proposalId: string;
  jobId: string;
  mediaType: OriGenerationMediaType;
  resumeText: string;
}

export function OriSettingsOverlay({
  sessionId,
  proposalId,
  tool,
  catalogs,
  onClose,
  onSubmitted,
}: {
  sessionId: string;
  proposalId: string;
  /**
   * 卡上报的工具(壳已按注册表核过有面板)。GET 回来之前只用它画顶栏文案;
   * 面板按 GET 回来的 `detail.tool` 取(同一行数据,两者相同)。
   */
  tool: OriSettingsPanelTool;
  /** RSC 注入的六面模型供给(与各工具 /suite 页同源,见 ori-settings-panels.tsx)。 */
  catalogs: OriSettingsCatalogs;
  /** 右上 ✕(以及提交成功后由壳关掉)。 */
  onClose: () => void;
  /** PATCH + confirm 全成功。壳据此关面板、发回执气泡、报在途格。 */
  onSubmitted: (result: OriSettingsSubmitted) => void;
}): ReactElement {
  const { refreshCredits } = useAppContext();
  const label = oriSettingsPanelLabel(tool);
  const [detail, setDetail] = useState<z.infer<
    typeof OriProposalDetail
  > | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  /* 挂载即取:表单值只在服务端(批④ 纪律),没有它面板无从水合。 */
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(
          `/api/ori/sessions/${encodeURIComponent(sessionId)}/proposals/${encodeURIComponent(proposalId)}`
        );
        const payload: unknown = await res.json().catch(() => null);
        if (!alive) return;
        const parsed = DetailEnvelope.safeParse(payload);
        if (!parsed.success) {
          setLoadError(
            errorMessageOf(payload, "Couldn't load this generation's settings.")
          );
          return;
        }
        if (parsed.data.data.state !== 'proposed') {
          /* 已经提交过的卡改不了设置 —— 说清楚,而不是给一张提交必 409 的表单。 */
          setLoadError('This generation was already submitted.');
          return;
        }
        setDetail(parsed.data.data);
      } catch {
        if (alive) setLoadError("Couldn't reach the server — try again.");
      }
    })();
    return () => {
      alive = false;
    };
  }, [sessionId, proposalId]);

  const handleSubmit: OriSettingsPanelSubmit = async (input, meta) => {
    const base = `/api/ori/sessions/${encodeURIComponent(sessionId)}/proposals/${encodeURIComponent(proposalId)}`;
    try {
      /* 1) PATCH:服务端重校验 + 重定价 + 重发同 proposalId 的确认卡。 */
      const patchBody: OriProposalPatchInput = { formId: meta.formId, input };
      const patchRes = await fetch(base, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patchBody),
      });
      const patchPayload: unknown = await patchRes.json().catch(() => null);
      const patched = PatchEnvelope.safeParse(patchPayload);
      if (!patched.success) {
        toast.error(
          errorMessageOf(patchPayload, "Couldn't update these settings.")
        );
        return false;
      }
      const block = patched.data.data.block;

      /*
       * 2) 立刻按**新卡上的价**走既有 confirm。quotedCredits 用服务端刚算的
       * 那个数,不用面板自己估的 `meta.credits`:两者理应一致,但真正扣的
       * 是服务端那份,卡上写 A 账上扣 B 是资金级 bug。
       */
      const confirmBody: OriConfirmInput = { quotedCredits: block.credits };
      const confirmRes = await fetch(`${base}/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(confirmBody),
      });
      const confirmPayload: unknown = await confirmRes.json().catch(() => null);
      const confirmed = ConfirmEnvelope.safeParse(confirmPayload);
      if (!confirmed.success) {
        toast.error(
          errorMessageOf(
            confirmPayload,
            "Couldn't start this generation. Try again in a moment."
          )
        );
        return false;
      }

      /* 受理即预扣 —— 不刷顶栏芯片会一直显示旧余额。 */
      void refreshCredits?.();
      toast.success('Generation started in Creations');
      onSubmitted({
        proposalId,
        jobId: confirmed.data.data.jobId,
        mediaType: block.mediaType,
        resumeText: RESUME_TEXT,
      });
      return true;
    } catch {
      toast.error("Couldn't reach the server — try again.");
      return false;
    }
  };

  /* 还在取 / 取失败:骨架画顶栏 + 状态,✕ 始终可用。 */
  if (!detail) {
    return (
      <OriSettingsFrame label={label} onClose={onClose} error={loadError} />
    );
  }

  /*
   * 面板按 GET 回来的 tool 取(spec §3)。卡与 GET 读的是同一行,这里查不到
   * 只可能是壳与注册表走散(壳按注册表分流,理论上不会)—— 说清楚,不摆一
   * 张错的表。
   */
  if (!hasOriSettingsPanel(detail.tool)) {
    return (
      <OriSettingsFrame
        label={label}
        onClose={onClose}
        error="This tool's settings can't be changed here."
      />
    );
  }

  return (
    <OriSettingsPanel
      tool={detail.tool}
      detail={detail}
      catalogs={catalogs}
      onSubmit={handleSubmit}
      onClose={onClose}
    />
  );
}
