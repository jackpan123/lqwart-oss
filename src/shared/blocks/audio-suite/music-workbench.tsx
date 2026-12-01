'use client';

/**
 * Create Music 工作台(`/suite/create-music[/{model}]`)—— **宿主**。
 *
 * 2026-09-02 批⑩:左栏那张表整个抽成了 `MusicFormPanel`(music-form-panel.tsx,
 * 抽法照 image-suite/creation-form-panel.tsx),同一张面板在 Ori 聊天列的
 * Change settings 里以 mode 'chat' 复用。这里只剩三件事:
 *
 *   1. `useAudioGeneration` 的提交闭环(幂等键 / 未登录跳登录 / 追单格 / 失败格
 *      重试 / 成功刷资产库)—— 面板拼好提交体交过来,这里调 `generation.submit`;
 *      面板自己**不打网络**。
 *   2. 右栏资产库 + 浮层落点:面板的参考图来源面板 portal 回这个 `relative`
 *      容器(它是 `absolute inset-2` 一档,量的就是这个盒子),DOM 位置与抽取前
 *   3. 把面板回报的档位(Quick Clip / Full Song)映射成那一档的模型喂给 hook:
 *      `useAudioGeneration` 每次渲染都收到新的 modelSlug,切 tab 不需要拆两个
 *      hook,hook 内部的 trackedJobs 也不会因此重置(切档不该清掉正在跑的那一单)。
 *
 * 面的规格、「一面两模型」的来龙去脉、Song Control 的推断依据都跟着表单搬到了
 * 面板文件的头注 —— 改这一面的形态去那边,改提交链路才在这里。
 *
 * ## 这一面栽过的两次「注释比代码晚一轮」(仍然值得记着)
 *
 * 1. 头注曾写「本面不接真实生成、Generate 只弹一句即将上线」,而代码 2026-08-17
 *    就接上了真生成并真扣分。
 * 2. 头注曾写「mode / references / duration 三个控件提交时一个都没传」—— 那是
 *    2026-08-18 上午的实情,当天下午 mode 与 duration 就接上了(references 于
 *    0042 接线)。
 *
 * 过时的注释比没有注释更贵:下一个人据此做判断会直接做错。改这一面时请连注释一起改。
 */
import { useState } from 'react';

import { AssetLibrary } from '@/shared/blocks/image-suite/asset-library';
import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';

import type { AudioToolConfig } from './data';
import {
  MusicFormPanel,
  type MusicSubmitInput,
  type SongMode,
} from './music-form-panel';
import type { AudioToolModel } from './tool-model';
import { useAudioGeneration } from './use-audio-generation';

/** 工作台模式没有 ✕(不是覆盖层),契约上的 onClose 给个空函数。 */
const noop = () => {};

export function MusicWorkbench({
  tool,
  model,
  fullModel = null,
}: {
  tool: AudioToolConfig;
  /** Quick Clip 档(`audio.music` → Lyria 3,固定 30s);null = 未上架。 */
  model: AudioToolModel | null;
  /**
   * Full Song 档(`audio.music_long` → Cassette,10–180s);null = 这一档未上架。
   *
   * 两档**各自独立地**可能缺席 —— 所以不是一个 model 加一个开关,而是两条。
   * 缺席的那一档把自己的 tab 闸死,另一档照常可用。
   */
  fullModel?: AudioToolModel | null;
}) {
  /**
   * 面板当前档位的镜像 —— hook 要在**渲染期**拿到那一档的 modelSlug(`ready`
   * 与提交 formId 都按它算)。面板首帧恒是 'quick'(工作台不传 initialInput),
   * 这里的初值与之相同;之后由 onModeChange 同步。
   */
  const [mode, setMode] = useState<SongMode>('quick');
  const activeModel = mode === 'full' ? fullModel : model;

  const generation = useAudioGeneration({
    tool: tool.slug,
    modelSlug: activeModel?.slug ?? null,
    modelName: activeModel?.name ?? tool.defaultModel,
  });

  /*
   * 右栏 relative 容器交给面板做浮层落点(portal)。用 state 而不是 ref:
   * 首帧容器还没挂上,面板要在它挂上之后再渲染一次才拿得到节点。
   */
  const [overlayContainer, setOverlayContainer] =
    useState<HTMLDivElement | null>(null);

  return (
    <SuiteShell
      domain="audio"
      left={
        <MusicFormPanel
          mode="workbench"
          tool={tool}
          model={model}
          fullModel={fullModel}
          onModeChange={setMode}
          /*
           * 面板交出的 input 就是 hook 真正 POST 的 `input`(tool / prompt /
           * duration / imageUrl)。hook 只读它认识的键,`tool` 由它自己按
           * opts.tool 再写一遍;幂等键 / 登录闸 / 错误映射都在 hook 里,失败
           * 文案经 submitError 回到面板,所以这里恒回 true —— 工作台模式下
           * 面板本来就常驻,「回 false 保持打开」在这里没有第二种可能。
           */
          onSubmit={async (input) => {
            await generation.submit(input as MusicSubmitInput);
            return true;
          }}
          submitError={generation.submitError}
          submitting={generation.submitting}
          onClose={noop}
          overlayHost="right"
          overlayContainer={overlayContainer}
        />
      }
      right={
        /*
         * `relative` 是给 ReferencePickerPanel 撑参照系的:那个浮层是
         * `absolute inset-2` 一档,没有定位祖先就会飞到 <body> 的左上角
         * (image / video 两域的工作台也是这么挂的)。面板把它 portal 进来。
         */
        <div ref={setOverlayContainer} className="relative flex min-w-0 flex-1">
          <AssetLibrary
            refreshToken={generation.libraryRefreshToken}
            leadingCells={generation.leadingCells}
          />
        </div>
      }
    />
  );
}
