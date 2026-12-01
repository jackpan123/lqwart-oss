'use client';

/**
 * 可选详情 textarea(带 Upload 截图钮)+ Submit。
 *
 * 落库复用既有 /api/user/submit-feedback(content + page),分类以
 * `[Director] {category}` 前缀进 content —— 不为一个弹窗单开表;截图走
 * /api/storage/upload-image(字段 **files 复数**、响应读 **data.urls[0]**,
 * grab-frame-dialog 同款契约),URL 附在 content 末行。
 */
import { useRef, useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import { toast } from 'sonner';

import { usePathname } from '@/core/i18n/navigation';
import { useAppContext } from '@/shared/contexts/app';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';

const FEEDBACK_CATEGORIES = [
  'The agent got my request wrong',
  'Problem in the editor (shots, scenes, timeline)',
  'Poor generation quality',
  'Credits or billing',
  'Slowness or a bug',
  'Idea or feature request',
  'Other',
] as const;

export function DirectorFeedbackDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const pathname = usePathname();
  const { user, openSignModal } = useAppContext();
  const [category, setCategory] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [details, setDetails] = useState('');
  const [attachment, setAttachment] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  /** 上传代数:关弹窗即作废在途上传,晚到的 URL 不许写回(竞态实锤)。 */
  const uploadSeq = useRef(0);

  const reset = () => {
    uploadSeq.current += 1;
    setCategory(null);
    setMenuOpen(false);
    setDetails('');
    setAttachment(null);
    setUploading(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const upload = async (file: File) => {
    // example 页公开可达:未登录先引导登录,别让人白填(后端会拒)。
    if (!user) {
      openSignModal();
      return;
    }
    const seq = ++uploadSeq.current;
    setUploading(true);
    try {
      const form = new FormData();
      form.append('files', file);
      const res = await fetch('/api/storage/upload-image', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json()) as {
        data?: { urls?: string[] };
        message?: string;
      };
      if (seq !== uploadSeq.current) return; // 弹窗已关/已重开,丢弃陈旧结果。
      const url = payload.data?.urls?.[0];
      if (!url) {
        toast.error(payload.message ?? 'Upload failed.');
        return;
      }
      setAttachment(url);
    } catch {
      if (seq === uploadSeq.current) toast.error('Upload failed.');
    } finally {
      if (seq === uploadSeq.current) setUploading(false);
    }
  };

  const canSubmit = Boolean(category) && !submitting && !uploading;

  const submit = async () => {
    if (!canSubmit || !category) return;
    if (!user) {
      openSignModal();
      return;
    }
    setSubmitting(true);
    try {
      const lines = [`[Director] ${category}`];
      if (details.trim()) lines.push(details.trim());
      if (attachment) lines.push(`Attachment: ${attachment}`);
      const res = await fetch('/api/user/submit-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: lines.join('\n'), page: pathname }),
      });
      const payload = (await res.json()) as { code?: number; message?: string };
      if (payload.code !== 0) {
        toast.error(payload.message ?? 'Could not send feedback.');
        return;
      }
      toast.success('Thanks — feedback sent.');
      handleOpenChange(false);
    } catch {
      toast.error('Could not send feedback.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="w-[calc(100vw-32px)] max-w-[348px] gap-0 rounded-[16px] border-white/10 bg-[#161718] p-6 text-white sm:max-w-[348px]"
      >
        <div className="flex items-center justify-between">
          <DialogTitle className="text-[16px] font-semibold text-white">
            Help us make this better
          </DialogTitle>
          <button
            type="button"
            aria-label="Close"
            onClick={() => handleOpenChange(false)}
            className="flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-[#8a9095] transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <p className="mt-5 text-[13px] font-medium text-[#d5d7da]">
          What went wrong?
        </p>
        {/* Radix DropdownMenu:Esc 先收菜单不关弹窗、外点即收(对抗审查实锤,
            替换掉此前的手绘下拉)。 */}
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="mt-2 flex h-9 w-full cursor-pointer items-center justify-between rounded-[8px] border border-white/10 bg-white/[0.03] px-3 text-left text-[13px] text-white transition-colors hover:border-white/20"
            >
              <span className={category ? '' : 'text-[#8a9095]'}>
                {category ?? 'Select'}
              </span>
              <svg
                width="12"
                height="12"
                viewBox="0 0 12 12"
                fill="none"
                className="text-[#8a9095]"
              >
                <path
                  d="M3 4.5L6 7.5L9 4.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            sideOffset={4}
            className="w-[var(--radix-dropdown-menu-trigger-width)] rounded-[10px] border-white/10 bg-[#1c1d1f] p-1"
          >
            {FEEDBACK_CATEGORIES.map((item) => (
              <DropdownMenuItem
                key={item}
                onSelect={() => setCategory(item)}
                className="cursor-pointer rounded-[6px] px-2.5 py-1.5 text-[13px] text-[#d5d7da] focus:bg-white/[0.06] focus:text-white"
              >
                {item}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <p className="mt-4 text-[13px] font-medium text-[#d5d7da]">
          Add more details (optional)
        </p>
        <div className="relative mt-2">
          <textarea
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            rows={4}
            // 服务端 content ≤5000;留出分类前缀 + Attachment 行的余量。
            maxLength={4800}
            placeholder="Tell us what happened. A screenshot or video helps if you have one."
            className="w-full resize-none rounded-[8px] border border-white/10 bg-white/[0.03] px-3 py-2.5 pb-9 text-[13px] leading-relaxed text-white outline-none placeholder:text-[#8a9095] focus:border-white/20"
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="absolute right-2.5 bottom-3.5 flex cursor-pointer items-center gap-1 text-[12px] font-medium text-[#c8cbd0] transition-colors hover:text-white disabled:cursor-default disabled:opacity-60"
          >
            {uploading ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Plus size={12} />
            )}
            {attachment ? 'Uploaded' : 'Upload'}
          </button>
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void submit()}
            className="flex h-9 cursor-pointer items-center rounded-[8px] bg-white/[0.08] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-white/[0.14] disabled:cursor-default disabled:text-[#6f7479] disabled:hover:bg-white/[0.08]"
          >
            {submitting ? 'Sending…' : 'Submit'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
