'use client';

/**
 * 剧本全文弹窗,两个页签:
 * - 分场剧本:逐场列出看板上的场景描述(编剧写进去的地点/动作/台词);
 * - 上传原文:用户上传/粘贴的剧本原文(director_series_doc.full_text,
 *   `GET /api/director/projects/[id]/plan`)。没上传过原文的项目不出这一页。
 *
 * 编剧阶段收尾的「满意，请继续 / 我要修改」门要用户判断剧情,但此前全文
 * 只在流水线画布「我的剧本」卡里以缩放后的小字出现,Storyboard 场景头又
 * 只有一行 —— 用户找不到地方读全文。卡片「查看 →」与聊天里剧本确认门的
 * 「查看剧本全文」都打开这一个弹窗。
 */
import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import type { DirectorScene } from '@/shared/contracts/director';

import { useDirectorStudioT } from './director-studio-i18n';

type ScriptTab = 'scenes' | 'source';

/** 读项目的上传原文;没有剧本档案(404)或原文为空 → 空串。 */
async function fetchSourceText(projectId: string): Promise<string> {
  const res = await fetch(`/api/director/projects/${projectId}/plan`);
  const body = (await res.json().catch(() => null)) as {
    success?: boolean;
    data?: { fullText?: unknown };
  } | null;
  const text = body?.success ? body.data?.fullText : '';
  return typeof text === 'string' ? text.trim() : '';
}

/** 有描述的场景按看板顺序编号(与画布「我的剧本」卡同一口径)。 */
export function scriptScenes(scenes: readonly DirectorScene[]) {
  return scenes
    .map((scene, index) => ({
      id: scene.id,
      n: index + 1,
      text: scene.description.trim(),
    }))
    .filter((scene) => scene.text);
}

export function DirectorScriptDialog({
  open,
  onOpenChange,
  title,
  scenes,
  projectId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  scenes: readonly DirectorScene[];
  projectId?: string | null;
}) {
  const t = useDirectorStudioT();
  const lines = scriptScenes(scenes);
  const [tab, setTab] = useState<ScriptTab>('scenes');
  /* 原文每次打开重读一次(重导入会覆盖同一份档案);null = 还没读到。 */
  const [source, setSource] = useState<{
    projectId: string;
    text: string;
  } | null>(null);
  useEffect(() => {
    if (!open || !projectId) return;
    let cancelled = false;
    fetchSourceText(projectId)
      .then((text) => {
        if (!cancelled) setSource({ projectId, text });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, projectId]);
  const sourceText =
    source && source.projectId === projectId ? source.text : '';
  /* 还没分场(编剧没写看板)但有原文时,直接落到原文页。 */
  const active: ScriptTab =
    sourceText && (tab === 'source' || lines.length === 0) ? 'source' : 'scenes';
  const copy = () => {
    const text =
      active === 'source'
        ? sourceText
        : lines
            .map((line) =>
              t('canvas.sceneLine', { n: line.n, text: line.text })
            )
            .join('\n\n');
    void navigator.clipboard
      ?.writeText(text)
      .then(() => toast.success(t('scriptView.copied')))
      .catch(() => undefined);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-0 rounded-[16px] border-[#d6e1ff1f] bg-[#101112] p-0 text-white sm:max-w-[720px]">
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-6 pt-5 pb-4 pr-12">
          <div className="min-w-0">
            <DialogTitle className="text-[18px] leading-[26px]">
              {t('canvas.myScript')}
            </DialogTitle>
            <DialogDescription className="mt-1 text-[13px] text-[#8a9095]">
              {title ? `《${title}》 · ` : ''}
              {active === 'source'
                ? t('scriptView.chars', { count: sourceText.length })
                : t('scriptView.count', { count: lines.length })}
            </DialogDescription>
            {sourceText ? (
              <div role="tablist" className="mt-3 flex gap-1.5">
                {(['scenes', 'source'] as const).map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active === id}
                    onClick={() => setTab(id)}
                    className={`rounded-full px-3 py-1 text-[12px] transition-colors ${
                      active === id
                        ? 'bg-white text-black'
                        : 'bg-white/10 text-[#b0b4ba] hover:text-white'
                    }`}
                  >
                    {t(`scriptView.tabs.${id}`)}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          {(active === 'source' ? sourceText : lines.length > 0) ? (
            <button
              type="button"
              onClick={copy}
              className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 px-3 py-1 text-[12px] text-[#edeef0] hover:bg-white/10"
            >
              <Copy size={13} />
              {t('canvas.copyScript')}
            </button>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {active === 'source' ? (
            <p className="m-0 text-[14px] leading-7 whitespace-pre-wrap text-[#edeef0]">
              {sourceText}
            </p>
          ) : lines.length === 0 ? (
            <p className="m-0 text-[14px] text-[#8a9095]">
              {t('canvas.noScript')}
            </p>
          ) : (
            <ol className="m-0 flex list-none flex-col gap-5 p-0">
              {lines.map((line) => (
                <li key={line.id}>
                  <h3 className="m-0 text-[13px] font-semibold tracking-wide text-[#8a9095] uppercase">
                    {t('scriptView.scene', { n: line.n })}
                  </h3>
                  <p className="m-0 mt-1.5 text-[14px] leading-7 whitespace-pre-wrap text-[#edeef0]">
                    {line.text}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
