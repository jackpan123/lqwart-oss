'use client';

/**
 * `e.s(["FinalVideoOutputBlock",()=>J],765356)`)。
 *
 * 头 + 内嵌播放器 + `Download` / `Send to Editor` 两颗药丸钮。我们此前只有
 * 一张只被静态回放壳用的 TrailerCard,真聊天里跑完一部片,用户在对话里既
 * 拿不到成片也没有下一步入口。
 *
 * rounded-b-[24px]`、头行 `h-14 py-4 pr-2.5 pl-4`、播放器框 `rounded-[18px]`
 * 品牌贴图,我们放自己的 BrandMark —— 不热链、也不冒用对方的标。
 *
 * ⚠️ 事件源:服务端导出完成后落一条 `ui_block` 事件,payload 形状 =
 * 契约层的 `AgentFinalVideoBlock`。**不需要新的 event kind**(ui_block 早在
 * AGENT_EVENT_KINDS 里)。写入方 2026-09-06 已落地(models/director-agent-turn.ts
 * 的 export_video 收尾处),这张卡在生产聊天里会真出现。
 */
import { useState } from 'react';
import { Download, LayoutPanelTop, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { BrandMark } from '@/shared/blocks/common/brand-mark';
import { saveBlob } from '@/shared/blocks/image-suite/asset-download';
import { assetUrl, corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';
import { AgentFinalVideoBlock } from '@/shared/contracts/agent-chat';

import { defineAgentUiBlock } from './registry';

export const AGENT_SEND_TO_EDITOR_MESSAGE =
  'Move this video into the editor so I can keep refining it.';

/*
 * 形状的**单一真相源在契约层**(contracts/agent-chat.ts)。此前这里另写了
 * 一份字段完全相同的 zod —— 两份定义同时存在,以后一边加字段另一边静默不认,
 * 服务端落的卡就会安静地不渲染。这里只把它转出去(值与类型同名同出)。
 */
export { AgentFinalVideoBlock };

const ACTION_BUTTON_CLASS =
  'flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[linear-gradient(180deg,rgba(214,225,255,0.25)_0%,rgba(214,225,255,0.1)_100%)] text-[13px] font-semibold text-[#edeef0] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2)] transition-[filter] hover:brightness-125 disabled:cursor-default disabled:opacity-60';

export function AgentFinalVideoCard({
  block,
  busy,
  onSendToEditor,
}: {
  block: AgentFinalVideoBlock;
  busy?: boolean;
  onSendToEditor: () => void;
}) {
  const [downloading, setDownloading] = useState(false);
  /* 缺 media base 时 assetUrl 返 null ⇒ 整卡不渲染(asset-url.ts 的既有
     纪律:不摆一个必然 404 的播放器)。 */
  const src = assetUrl(block.videoKey);
  const poster = block.posterKey ? assetUrl(block.posterKey) : null;
  const [sent, setSent] = useState(false);
  if (!src) return null;

  const download = async () => {
    /* media 域跨源,<a download> 会被浏览器当导航忽略 —— 经 CORS 独立缓存键
       fetch 成 blob 再交给 saveBlob(asset-download.ts 记着的 revoke 时序)。 */
    setDownloading(true);
    try {
      const res = await fetch(corsSafeUrl(src));
      if (!res.ok) throw new Error(String(res.status));
      saveBlob(await res.blob(), block.downloadName ?? 'director-export.mp4');
    } catch {
      toast.error('Download failed — try again in a moment.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="mt-1 flex w-full max-w-[360px] flex-col">
      {block.models && block.models.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-1.5 text-[12px] leading-4 text-[#8a9095]">
          {block.models.map((model, index) => (
            <span key={`${model}:${index}`}>
              {index === 0 ? 'Made with ' : null}
              <span className="text-[#b0b4ba]">{model}</span>
            </span>
          ))}
        </div>
      ) : null}

      <div className="relative flex flex-col overflow-hidden rounded-t-[20px] rounded-b-[24px] bg-[#141517] shadow-[inset_0px_1px_0px_0px_rgba(216,244,246,0.04),inset_0px_1px_0px_0px_rgba(217,237,254,0.15)]">
        <div className="flex h-14 items-center gap-3 py-4 pr-2.5 pl-4">
          <BrandMark size={20} className="block w-5 shrink-0 text-white" />
          <h3 className="min-w-0 flex-1 truncate bg-[linear-gradient(90deg,#FFEEFC_0%,#FF80DF_100%)] bg-clip-text text-[16px] leading-6 font-bold tracking-[-0.12px] text-transparent capitalize">
            {block.title}
          </h3>
        </div>
        <div className="flex flex-col px-1.5 pb-1.5">
          <div className="overflow-hidden rounded-[18px] border border-dashed border-[rgba(214,225,255,0.02)] bg-[#0d0e0f]">
            <video
              src={src}
              poster={poster ?? undefined}
              controls
              playsInline
              preload="metadata"
              className="aspect-video w-full object-contain"
            />
          </div>
        </div>
      </div>

      <div className="flex gap-1.5 px-1.5 py-3">
        <button
          type="button"
          onClick={() => void download()}
          disabled={downloading}
          className={ACTION_BUTTON_CLASS}
        >
          {downloading ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <Download size={16} />
          )}
          Download
        </button>
        {block.inEditor || sent ? null : (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setSent(true);
              onSendToEditor();
            }}
            className={ACTION_BUTTON_CLASS}
          >
            <LayoutPanelTop size={16} />
            Send to Editor
          </button>
        )}
      </div>
    </div>
  );
}

/** 注册项 —— 两个 agent 域(Director / Ori)都能把它拼进自己的注册表。 */
export const agentFinalVideoBlockEntry = defineAgentUiBlock(
  'final_video',
  (payload) => {
    const parsed = AgentFinalVideoBlock.safeParse(payload);
    return parsed.success ? parsed.data : null;
  },
  (block, ctx) => (
    <AgentFinalVideoCard
      block={block}
      busy={ctx.busy}
      onSendToEditor={() => ctx.onSend(AGENT_SEND_TO_EDITOR_MESSAGE)}
    />
  )
);
