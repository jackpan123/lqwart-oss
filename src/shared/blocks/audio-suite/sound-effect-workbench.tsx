'use client';

/**
 * Create Sound Effects 工作台(`/suite/create-sound-effect[/{model}]`)。
 *
 * 2026-09-02 批⑩起这里只剩**壳**:左栏整张表单(字段 / 文案 / 几何 / 胶囊池 /
 * Expand 编辑器)搬进了 `sound-effect-form-panel.tsx`,同一张面板也盖在 Ori
 * 本文件负责的是**页面级**的三件事:
 *
 * 1. `useAudioGeneration` —— 提交闭环(受理 → 追单 → 落资产库),幂等键 / 未登录
 *    跳登录 / 失败格重试全在 hook 里,一个字没动;
 * 2. 把面板交出来的提交体原样喂给 `generation.submit`(面板自己不打网络);
 * 3. 右栏资产库(在途格 + 完成即刷)。
 *
 * ⚠️ **这一面没有 Audio Model 行**,模型段只活在 URL 上(理由与规格出处见面板
 * 头注与 data.ts)。`[model]/page.tsx` 只认 `tool.defaultModel` 那一段。
 *
 * 本面已接真实生成(迁移 0033 / 0034,`fal-ai/elevenlabs/sound-effects/v2`),
 * 头注**曾经**写着「本面不接真实生成」而代码早就接上了,改这一面时请连注释一起改。
 */
import { AssetLibrary } from '@/shared/blocks/image-suite/asset-library';
import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';

import type { AudioToolConfig } from './data';
import { SoundEffectFormPanel } from './sound-effect-form-panel';
import type { AudioToolModel } from './tool-model';
import { useAudioGeneration } from './use-audio-generation';

/** 工作台形态没有 ✕(顶栏是返回钮),面板要求的 onClose 给个空函数。 */
const noop = () => {};

export function SoundEffectWorkbench({
  tool,
  model,
}: {
  tool: AudioToolConfig;
  /** registry 投影;null = 这一面未上架(Generate 置灰)。 */
  model: AudioToolModel | null;
}) {
  const generation = useAudioGeneration({
    tool: tool.slug,
    modelSlug: model?.slug ?? null,
    modelName: model?.name ?? tool.defaultModel,
  });

  return (
    <SuiteShell
      domain="audio"
      left={
        <SoundEffectFormPanel
          mode="workbench"
          tool={tool}
          model={model}
          /*
           * 面板交出的 `input` 就是抽取前这里直接传给 `generation.submit` 的那份
           * (prompt / Auto 关掉时的 duration / toolParams{promptInfluence,loop})。
           * hook 内部吞错误并落到 submitError,所以这里恒返回 true —— 工作台形态
           * 下面板不看这个布尔值(它没有「关掉」这一步)。
           */
          onSubmit={async (input) => {
            await generation.submit(input);
            return true;
          }}
          onClose={noop}
          submitError={generation.submitError}
          submitting={generation.submitting}
        />
      }
      right={
        <AssetLibrary
          refreshToken={generation.libraryRefreshToken}
          leadingCells={generation.leadingCells}
        />
      }
    />
  );
}
