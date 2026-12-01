'use client';

/**
 * - hero = create-character intro(标题 / 副标 / 预览视频,与 world 域同一个
 *   TemplateHero,数据由页面 SSR 传入)。
 * - 官方角色模板(template 表 resource_type=character,页面 SSR 一次取全量)的
 *   竖卡网格(3:4 封面 + 底部名字条),hover 出 Recreate 钮,点卡任意处开
 *   详情弹层;
 * - 详情弹层:左大图,右栏 PROMPT(可复制、超长 5 行截断 + See More)/
 *   SETTINGS(模型 chip + 风格 chip,风格缺省时只出模型)/ 底部 Recreate —— 与 image 域
 *   asset-templates-view 的弹层同构(几何与交互抄它,不复用组件:那份的
 *   SETTINGS 取 aspectRatio/resolutionTier,数据形状对不上)。
 *   配方(prompt / 模型 / 风格)预填进去,用户确认再 Generate。
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Image from 'next/image';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';

import { TemplateHero } from '@/shared/blocks/image-suite/asset-templates-view';
import type { TemplatePreset, TemplatesIntro } from '@/shared/blocks/image-suite/template-presets';
import { OaCloseBold } from '@/shared/blocks/icons/oa';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';

const MODEL_CHIP = 'nano-banana-pro';

function TemplateCard({
  template,
  onRecreate,
  onOpenDetail,
}: {
  template: TemplatePreset;
  onRecreate: (template: TemplatePreset) => void;
  onOpenDetail: (template: TemplatePreset) => void;
}) {
  return (
    <div className="group relative flex w-full flex-col overflow-clip rounded-[16px] p-[6px] text-left transition-opacity duration-200 active:opacity-80">
      <div className="pointer-events-none absolute inset-0 rounded-[16px] bg-[linear-gradient(0deg,rgba(214,225,255,0.02),rgba(214,225,255,0.02)),linear-gradient(135deg,rgba(211,237,248,0.11)_0%,rgba(255,255,255,0.1)_6.15%,rgba(255,255,255,0)_20.09%),linear-gradient(315deg,rgba(211,237,248,0.11)_0%,rgba(255,255,255,0.1)_6.82%,rgba(255,255,255,0)_18.46%)] transition-opacity group-hover:opacity-0" />
      <div className="pointer-events-none absolute inset-0 rounded-[16px] bg-[linear-gradient(0deg,rgba(214,225,255,0.02),rgba(214,225,255,0.02)),linear-gradient(135deg,rgba(251,35,194,1)_0%,rgba(251,35,194,0.3)_6.15%,rgba(251,35,194,0)_20.09%),linear-gradient(315deg,rgba(251,35,194,1)_0%,rgba(251,35,194,0.3)_6.82%,rgba(251,35,194,0)_18.46%)] opacity-0 transition-opacity group-hover:opacity-100" />
      <div className="pointer-events-none absolute inset-[1.5px] rounded-[14.5px] bg-[#1a1a1a]" />

      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-[10px] bg-white/5">
        <Image
          src={template.poster}
          alt={template.name}
          fill
          unoptimized
          sizes="240px"
          className="object-cover transition-all duration-300 group-hover:scale-[1.03]"
        />
        <div className="absolute inset-0 bg-[linear-gradient(to_top,rgba(0,0,0,0.42)_0%,rgba(0,0,0,0)_34%),rgba(0,0,0,0.42)] opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
        <div className="pointer-events-none absolute inset-0 z-2 flex items-end justify-center px-[6px] py-3">
          <button
            type="button"
            data-testid="character-template-card-recreate"
            onClick={(event) => {
              event.stopPropagation();
              onRecreate(template);
            }}
            className="pointer-events-auto h-8 min-w-[72px] translate-y-1 cursor-pointer rounded-[8px] bg-[#e71eb8] px-4 text-[12px] leading-4 font-medium tracking-[0.05px] text-white opacity-0 transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100 hover:bg-[#fb23c2] focus-visible:translate-y-0 focus-visible:opacity-100"
          >
            Recreate
          </button>
        </div>
      </div>
      <p className="relative w-full truncate px-2 pt-[6px] pb-[2px] text-center text-[12px] leading-4 font-medium tracking-[0.05px] text-[#9ba1a6]">
        {template.name}
      </p>

      <button
        type="button"
        data-testid="character-template-open"
        aria-label={`Open ${template.name} template`}
        onClick={() => onOpenDetail(template)}
        className="absolute inset-0 z-1 cursor-pointer rounded-[16px]"
      />
    </div>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center justify-between text-[11px] font-semibold tracking-[0.08em] text-[#696e77]">
      {children}
    </p>
  );
}

function TemplateDetailDialog({
  template,
  onClose,
  onRecreate,
}: {
  template: TemplatePreset | null;
  onClose: () => void;
  onRecreate: (template: TemplatePreset) => void;
}) {
  const [promptOpen, setPromptOpen] = useState(false);
  /** 退场动画那 200ms 里 template 已是 null,记住最后一张,内容不闪空。 */
  const lastRef = useRef<TemplatePreset | null>(null);
  useEffect(() => {
    if (template) lastRef.current = template;
  }, [template]);
  const shown = template ?? lastRef.current;

  const copyPrompt = async () => {
    if (!shown) return;
    try {
      await navigator.clipboard.writeText(shown.prompt);
      toast.success('Prompt copied');
    } catch {
      toast.error('Could not copy the prompt');
    }
  };

  const promptOverflows = (shown?.prompt.length ?? 0) > 300;

  const modelChip =
    typeof shown?.originInput?.model === 'string' && shown.originInput.model
      ? shown.originInput.model
      : MODEL_CHIP;

  return (
    <Dialog
      open={template !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        data-testid="character-template-detail"
        showCloseButton={false}
        overlayClassName="bg-[rgba(9,9,10,0.86)] backdrop-blur-[6px]"
        className="flex h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-[1400px] flex-col gap-0 overflow-hidden rounded-2xl border-[rgba(214,225,255,0.1)] bg-[#121314] p-0 text-[#edeef0] sm:max-w-[1400px] md:h-[calc(100vh-80px)] md:w-[calc(100vw-80px)] md:flex-row md:rounded-[20px]"
      >
        <DialogClose className="absolute top-3 right-3 z-10 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-[#696e77] text-white transition-colors hover:bg-[#7d838c]">
          <OaCloseBold size={16} />
          <span className="sr-only">Close template details</span>
        </DialogClose>
        {shown ? (
          <>
            <div className="flex h-[46%] w-full shrink-0 items-center justify-center overflow-hidden bg-[#101112] p-3 md:h-auto md:min-w-0 md:flex-1 md:p-8">
              <Image
                src={shown.poster}
                alt={shown.name}
                width={1325}
                height={1775}
                unoptimized
                className="h-full w-full rounded-xl object-contain"
              />
            </div>

            <div className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-white/[0.06] bg-[#1b1d1f] p-4 md:w-[420px] md:flex-none md:border-t-0 md:border-l md:p-6">
              <div className="min-w-0 shrink-0 pr-8">
                <DialogTitle className="truncate text-lg leading-7 font-medium text-[#edeef0]">
                  {shown.name}
                </DialogTitle>
                <DialogDescription className="sr-only">
                  Character template details
                </DialogDescription>
              </div>

              <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
                <div className="px-2 py-1">
                  <SectionLabel>
                    PROMPT
                    <button
                      type="button"
                      data-testid="character-template-copy-prompt"
                      aria-label="Copy prompt"
                      onClick={() => void copyPrompt()}
                      className="flex size-6 cursor-pointer items-center justify-center rounded-[6px] text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-[#edeef0]"
                    >
                      <Copy size={13} />
                    </button>
                  </SectionLabel>
                  <p
                    className={`mt-1.5 text-[13px] leading-5 whitespace-pre-wrap text-[#edeef0] ${
                      promptOverflows && !promptOpen ? 'line-clamp-5' : ''
                    }`}
                  >
                    {shown.prompt}
                  </p>
                  {promptOverflows ? (
                    <button
                      type="button"
                      onClick={() => setPromptOpen((current) => !current)}
                      className="mt-2 cursor-pointer text-xs font-semibold text-[#edeef0] hover:underline"
                    >
                      {promptOpen ? 'See Less' : 'See More'}
                    </button>
                  ) : null}
                </div>

                <div className="mt-4 px-2 py-1">
                  <SectionLabel>SETTINGS</SectionLabel>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {[modelChip, shown.style]
                      .filter((chip): chip is string => Boolean(chip))
                      .map((chip) => (
                        <span
                          key={chip}
                          className="rounded-[6px] bg-white/[0.08] px-1.5 py-0.5 text-[11px] leading-4 font-medium text-[#edeef0]"
                        >
                          {chip}
                        </span>
                      ))}
                  </div>
                </div>
              </div>

              <div className="mt-4 shrink-0 border-t border-white/[0.06] pt-4">
                <button
                  type="button"
                  data-testid="character-template-recreate"
                  onClick={() => onRecreate(shown)}
                  className="h-10 w-full cursor-pointer rounded-xl bg-[#e71eb8] px-6 text-sm font-medium text-white transition-colors hover:bg-[#fb23c2]"
                >
                  Recreate
                </button>
              </div>
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export function CharacterTemplatesView({
  templates,
  intro,
  onRecreate,
}: {
  /** 服务端一次取出的全量角色模板(spec §4.1 / §5.6)。 */
  templates: TemplatePreset[];
  /** create-character 的 intro;null = 退回固定标题、无副标无视频。 */
  intro: TemplatesIntro | null;
  /** Recreate:把配方带进 Describe 流程(宿主开全屏视图并预填)。 */
  onRecreate: (template: TemplatePreset) => void;
}) {
  const [detail, setDetail] = useState<TemplatePreset | null>(null);

  const recreate = (template: TemplatePreset) => {
    setDetail(null);
    onRecreate(template);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
      <TemplateHero
        title={intro?.title ?? 'Create Character'}
        subtitle={intro?.description ?? 'Design original characters from any idea or image'}
        videoUrl={intro?.previewVideoUrl ?? null}
      />
      {templates.length === 0 ? (
        <p className="py-10 text-center text-[13px] text-[#9ba1a6]">
          Official characters are temporarily unavailable.
        </p>
      ) : (
        <div
          data-testid="character-templates-grid"
          className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2.5"
        >
          {templates.map((template) => (
            <TemplateCard
              key={template.id}
              template={template}
              onRecreate={recreate}
              onOpenDetail={setDetail}
            />
          ))}
        </div>
      )}

      <TemplateDetailDialog
        template={detail}
        onClose={() => setDetail(null)}
        onRecreate={recreate}
      />
    </div>
  );
}
