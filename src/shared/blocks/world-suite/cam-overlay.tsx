'use client';

/**
 * World 域的同页镜头覆盖层 —— 把 3D World Cam 整屏盖在 /suite/world 上。
 *
 * 两条进入路(2026-09-01 起统一走这里,URL 全程停在 /suite/world):
 * - Templates 的 Enter:官方世界只读漫游(纯漫游态,中央 Take Shots 按钮);
 * - Choose a World 选中(?tool= 工具入口 / Quick Start 卡):官方模板或用户
 *   同构(setWorldViewerOptions({autoTakeShots:true}),不跳路由)。
 *
 * 工作台本体走 WorldCamClient(`ssr: false` 的客户端入口):它拖着 three.js 与
 * 泼溅渲染器,既不该压进 /suite/world 的首屏包(绝大多数人打开 World 域是去
 * 建世界的,不是去漫游的),也不能进 Cloudflare Worker 的部署包 —— 那会顶破
 * 10MB 上限,见 world-cam-client.tsx 头注。真进漫游才拉这一坨。
 */
import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';

import type { WorldSuiteModels } from './data';
import { WorldCamClient } from './world-cam-client';
import type { WorldEntity } from './world-entities';

/** 覆盖层的进入状态(null = 不在漫游,整块不渲染、连 chunk 都不拉)。 */
export type CamOverlayState =
  | {
      kind: 'template';
      template: TemplatePreset;
      mode: 'cam' | 'cast';
      /** 工具入口 = true(直接落拍摄态);Templates Enter = false(纯漫游)。 */
      autoTakeShots: boolean;
    }
  | {
      kind: 'world';
      world: WorldEntity;
      mode: 'cam' | 'cast';
      autoTakeShots: boolean;
    };

export function CamOverlay({
  state,
  models,
  onExit,
}: {
  state: CamOverlayState | null;
  models: WorldSuiteModels;
  onExit: () => void;
}) {
  if (!state) return null;
  if (state.kind === 'template') {
    // 漫游需要的三样在模板投影里都有,不必再回服务端要一次。没有全景的
    // 模板进去只有黑屏,直接不给进 —— 42 个官方世界都有,这条是防脏数据。
    if (!state.template.panoUrl) return null;
    return (
      <WorldCamClient
        mode={state.mode}
        models={models}
        templateWorld={{
          name: state.template.name,
          panoUrl: state.template.panoUrl,
          splatUrl: state.template.splatUrl ?? null,
          splatPreviewUrl: state.template.splatPreviewUrl ?? null,
        }}
        autoTakeShots={state.autoTakeShots}
        onExit={onExit}
      />
    );
  }
  // 用户自建世界:没有全景同样不给进(选择器只列 ready 世界,这条兜脏数据)。
  if (!state.world.world?.panoR2Key) return null;
  return (
    <WorldCamClient
      mode={state.mode}
      models={models}
      initialWorld={state.world}
      autoTakeShots={state.autoTakeShots}
      onExit={onExit}
    />
  );
}
