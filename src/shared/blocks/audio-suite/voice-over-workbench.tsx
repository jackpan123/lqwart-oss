'use client';

/**
 * Create voice-over 工作台(`/suite/create-voice-over[/{model}]`)。
 *
 * 2026-09-02 批⑩:左栏(头部 → Audio Model 行 → Prompt 卡 → 模板胶囊 → Voice
 * 卡 → Voice Control → 粘底 Generate)整块抽成 `VoiceOverFormPanel`,同一张表单
 * 也盖在 Ori 聊天列的「Change settings」上(mode 'chat')。这里只剩工作台专属
 * 的三件事:
 *
 * 1. **提交**:面板拼好提交体交出来,由这里送进 `useAudioGeneration().submit`
 *    (未登录跳登录 / 幂等键跨失败存活 / 错误映射 / 追单格 / 资产库刷新,与抽取
 *    前同一条链);
 *    状态,页面按段 `key` 重挂,面板 state 从头来);
 * 3. **右栏**:资产库,或者 —— 面板的浮层(音色库 / 模型选择)开着时 —— 整块换
 *    成浮层容器,面板把浮层 portal 进来(与抽取前「右面板整块替换」同一形态,
 *    资产库那一刻同样是卸载的)。
 *
 * `models` 数组与 data.ts 的 `VOICE_OVER_VARIANTS` 逐位对应,null = 那一档
 * 未上架(模型面板里列出但禁用)。四档滑杆 / 模板池 / 音色分道的说明见
 * voice-over-form-panel.tsx 头注。
 */
import { useState } from 'react';

import { useRouter } from '@/core/i18n/navigation';
import { AssetLibrary } from '@/shared/blocks/image-suite/asset-library';
import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';

import {
  VOICE_OVER_VARIANTS,
  voiceOverVariantBySegment,
  type AudioToolConfig,
} from './data';
import type { AudioToolModel } from './tool-model';
import { useAudioGeneration } from './use-audio-generation';
import { VoiceOverFormPanel } from './voice-over-form-panel';

const noop = () => {};

/** 面板交出的 `toolParams`(`Record<string, unknown>`),原样送进 submit。 */
const asToolParams = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export function VoiceOverWorkbench({
  tool,
  models,
  activeSegment,
  initialVoiceId,
  initialVoiceName,
}: {
  tool: AudioToolConfig;
  /** 与 VOICE_OVER_VARIANTS 逐位对应;null = 那一档未上架。 */
  models: (AudioToolModel | null)[];
  /** URL 模型段(页面已校验存在于 VOICE_OVER_VARIANTS)。 */
  activeSegment: string;
  /** `?voice=` 带进来的初始音色(Voice Library / My Voice 的落点)。 */
  initialVoiceId?: string;
  /** `?voiceName=` —— My Voice 的音色 id 不在静态库里,名字随 query 带过来。 */
  initialVoiceName?: string;
}) {
  const router = useRouter();
  const variant =
    voiceOverVariantBySegment(activeSegment) ?? VOICE_OVER_VARIANTS[0];
  const variantIndex = VOICE_OVER_VARIANTS.indexOf(variant);
  const model = models[variantIndex] ?? null;

  const generation = useAudioGeneration({
    tool: tool.slug,
    modelSlug: model?.slug ?? null,
    modelName: model?.name ?? tool.modelLabel ?? tool.defaultModel,
  });

  /**
   * 面板的浮层开着没有(面板经 onOverlayChange 回报)。开着 → 右栏整块换成浮层
   * 容器;容器由 callback ref 送回面板,面板把浮层 portal 进去。
   */
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [overlayContainer, setOverlayContainer] =
    useState<HTMLDivElement | null>(null);

  return (
    <SuiteShell
      domain="audio"
      left={
        <VoiceOverFormPanel
          mode="workbench"
          tool={tool}
          models={models}
          initialModelSlug={activeSegment}
          initialVoiceId={initialVoiceId}
          initialVoiceName={initialVoiceName}
          submitting={generation.submitting}
          submitError={generation.submitError}
          onSubmit={async (input) => {
            await generation.submit({
              prompt: typeof input.prompt === 'string' ? input.prompt : '',
              toolParams: asToolParams(input.toolParams),
            });
            return true;
          }}
          onClose={noop}
          onModelChange={(segment) =>
            router.push(`/suite/create-voice-over/${segment}`)
          }
          onOverlayChange={(overlay) => setOverlayOpen(overlay !== 'none')}
          overlayHost="right"
          overlayContainer={overlayContainer}
        />
      }
      right={
        overlayOpen ? (
          <div
            ref={setOverlayContainer}
            className="flex min-h-0 min-w-0 flex-1 flex-col"
          />
        ) : (
          <AssetLibrary
            refreshToken={generation.libraryRefreshToken}
            leadingCells={generation.leadingCells}
          />
        )
      }
    />
  );
}
