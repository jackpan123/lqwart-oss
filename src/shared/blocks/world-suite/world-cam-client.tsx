'use client';

/**
 * 世界镜头工作台的**纯客户端**入口 —— `/suite/3d-world-cam`、`/suite/cast-in-scene`
 * 与 World 域 Templates 的 Enter 覆盖层都从这里进。
 *
 * 为什么非要隔这一层:WorldCamPage 拖着 three.js 与泼溅渲染器
 * (`@sparkjsdev/spark`,带内联 WASM 的 4.7MB)。页面直接 import 它,Next 会把这
 * 整棵树也编一份 SSR chunk 塞进 Cloudflare Worker 的部署包 —— 实测那一下把
 * gzip 后的 worker 从 ~9MB 顶到 **10.24MB,越过 CF 10MB 的硬上限,部署直接失败**。
 * 全屏工作台没有任何 SSR 价值(不吃 SEO、首屏就是个黑底视口),`ssr: false` 把
 * 整棵树钉在客户端,服务端一个字节都不带。
 *
 * (泼溅渲染器在 splat-viewer 里还有第二层动态 import:进了工作台也要真开始漫游
 * 才拉那 4.7MB。)
 */
import dynamic from 'next/dynamic';

import type { WorldSuiteModels } from './data';
import type { TemplateWorld } from './world-cam';
import type { WorldEntity } from './world-entities';

const WorldCamPage = dynamic(
  () => import('./world-cam').then((mod) => mod.WorldCamPage),
  {
    ssr: false,
    // 工作台自己有加载态,这里只要一块不闪白的底。
    loading: () => <div className="fixed inset-0 z-[60] bg-black" />,
  }
);

export function WorldCamClient(props: {
  mode: 'cam' | 'cast';
  models: WorldSuiteModels;
  templateWorld?: TemplateWorld | null;
  /** 域页 Choose a World 选中的用户世界(同页覆盖层直开)。 */
  initialWorld?: WorldEntity | null;
  autoTakeShots?: boolean;
  onExit?: () => void;
}) {
  return <WorldCamPage {...props} />;
}
