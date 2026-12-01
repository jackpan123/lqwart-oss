'use client';

/**
 * Edit Image 工作台的客户端入口:整棵工作台走 `ssr: false` 的 dynamic()。
 *
 * 工作台里的画布(edit-canvas.tsx)在 effect 里动态 import `leafer-editor`;
 * 只要工作台本身在服务端模块图里,Turbopack 就会为 leafer 编一份 SSR chunk
 * (313 KB / ~99 KB gz),OpenNext 再把它打进 Cloudflare Worker —— 2026-09-11
 * Worker 离 10 MiB(gzip)上限只剩 4%,Workers Builds 连续失败。工作台是纯
 * 客户端交互面(与 world-cam-client.tsx 的 WorldCamPage 同一做法),SSR 少的
 * 只是首帧一块底。
 */
import dynamic from 'next/dynamic';

import type { EditImageWorkbench as EditImageWorkbenchType } from './edit-image-workbench';

type Props = Parameters<typeof EditImageWorkbenchType>[0];

const EditImageWorkbench = dynamic(
  () =>
    import('./edit-image-workbench').then((mod) => mod.EditImageWorkbench),
  {
    ssr: false,
    loading: () => <div className="min-h-screen w-full bg-[#090a0a]" />,
  }
);

export function EditImageWorkbenchClient(props: Props) {
  return <EditImageWorkbench {...props} />;
}
