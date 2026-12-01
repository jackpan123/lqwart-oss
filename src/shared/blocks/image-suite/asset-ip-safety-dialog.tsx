'use client';

/**
 * IP 安全扫描弹层 —— 详情弹层 🛡 与批量条 🛡 共用的那一个。
 *
 *   标题 `Check IP Safety` / 说明一句 / `Cancel` + `Check ✦{价}`。
 * 按钮不该长得和收藏一样。报价与实扣同源(`IP_SCAN_CREDITS × 待扫张数`),
 * 已有结论的那些不计入报价也不重复收费(服务端默认复用)。
 *
 * 扫完原地换成结果视图,不关弹层:用户点这个钮就是为了看结论,弹一下就没
 * 等于把结论藏进了另一个入口。
 *
 * `potential matches`,不说「安全」或「可商用」。
 */

import { useState } from 'react';
import { AlertTriangle, Loader2, ShieldCheck, Sparkles } from 'lucide-react';

import {
  AssetIpScanBatch,
  type AssetIpScan,
  type IpFinding,
} from '@/shared/contracts/asset-actions';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';

const ScanEnvelope = itemEnvelope(AssetIpScanBatch);

/** 与 models/asset-ip-scan.ts 的 `IP_SCAN_CREDITS` 同值(报价 = 实扣)。 */
export const IP_SCAN_CREDITS = 10;

const KIND_LABEL: Record<IpFinding['kind'], string> = {
  character: 'Character',
  brand: 'Brand',
  artwork: 'Artwork',
  person: 'Person',
};

type Phase =
  | { step: 'confirm' }
  | { step: 'scanning' }
  | { step: 'done'; scans: AssetIpScan[] }
  | { step: 'error'; message: string };

export function AssetIpSafetyDialog({
  assetIds,
  open,
  onOpenChange,
}: {
  /** 待扫资产。批量条给一整批,详情弹层给一张 —— 同一个组件两处用。 */
  assetIds: readonly string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [phase, setPhase] = useState<Phase>({ step: 'confirm' });

  // 每次重新打开都回到报价页:上一次的结论留在屏幕上会让用户以为这次也
  // 扫过了(而其实还没花钱、还没扫)。
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && phase.step !== 'confirm') setPhase({ step: 'confirm' });
  }

  const price = IP_SCAN_CREDITS * assetIds.length;

  const run = async () => {
    setPhase({ step: 'scanning' });
    try {
      const res = await fetch('/api/assets/ip-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetIds: [...assetIds] }),
      });
      const payload: unknown = await res.json();
      const ok = ScanEnvelope.safeParse(payload);
      if (ok.success) {
        setPhase({ step: 'done', scans: ok.data.data.scans });
        return;
      }
      const err = ErrorEnvelope.safeParse(payload);
      setPhase({
        step: 'error',
        message: err.success
          ? err.data.error.code === 'insufficient_credits'
            ? "You don't have enough credits for this scan."
            : (err.data.error.details as { reason?: string } | undefined)
                  ?.reason === 'unconfigured'
              ? 'IP safety checks are not available right now.'
              : err.data.error.message
          : "The scan didn't go through. Try again.",
      });
    } catch {
      setPhase({ step: 'error', message: "The scan didn't go through. Try again." });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="asset-ip-safety-dialog"
        className="max-w-[440px] gap-0 rounded-[16px] border-[rgba(214,225,255,0.1)] bg-[#17181a] p-5 text-[#edeef0]"
      >
        <DialogTitle className="text-[15px] font-bold">
          Check IP Safety
        </DialogTitle>
        <DialogDescription className="mt-1.5 text-[13px] leading-5 text-[#9ba1a6]">
          {phase.step === 'done'
            ? 'Potential intellectual property matches found by an automated check. This is a heads-up, not legal advice.'
            : `Scan ${assetIds.length === 1 ? 'this image' : `these ${assetIds.length} images`} for potential intellectual property matches.`}
        </DialogDescription>

        {phase.step === 'done' && <ScanResults scans={phase.scans} />}

        {phase.step === 'error' && (
          <p
            data-testid="asset-ip-safety-error"
            className="mt-4 rounded-[10px] bg-[#ff6b81]/10 px-3 py-2 text-[13px] text-[#ff9aa9]"
          >
            {phase.message}
          </p>
        )}

        <div className="mt-5 flex items-center justify-end gap-2">
          {phase.step === 'done' ? (
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="h-9 cursor-pointer rounded-full bg-[#fb23c2] px-4 text-[13px] font-semibold text-white transition-all hover:brightness-110"
            >
              Done
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={phase.step === 'scanning'}
                onClick={() => onOpenChange(false)}
                className="h-9 cursor-pointer rounded-full bg-white/[0.08] px-4 text-[13px] font-semibold text-[#edeef0] transition-colors hover:bg-white/[0.14] disabled:cursor-default disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="asset-ip-safety-run"
                disabled={phase.step === 'scanning' || assetIds.length === 0}
                onClick={() => void run()}
                className="flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-[#fb23c2] px-4 text-[13px] font-semibold text-white transition-all hover:brightness-110 disabled:cursor-default disabled:opacity-60"
              >
                {phase.step === 'scanning' ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Checking…
                  </>
                ) : (
                  <>
                    {phase.step === 'error' ? 'Try again' : 'Check'}
                    <Sparkles size={13} />
                    {price}
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 结果视图。
 *
 * `clear` 与「有命中」分开呈现,而 `failed` 单独一类 —— 「没查出问题」和
 * 「没查成」在这里必须一眼分得开(契约层同一条三态纪律)。
 */
function ScanResults({ scans }: { scans: readonly AssetIpScan[] }) {
  const flagged = scans.filter((scan) => scan.status === 'flagged');
  const clear = scans.filter((scan) => scan.status === 'clear');
  const failed = scans.filter((scan) => scan.status === 'failed');

  return (
    <div
      data-testid="asset-ip-safety-results"
      className="mt-4 max-h-[320px] space-y-2 overflow-y-auto"
    >
      {clear.length > 0 && (
        <p className="flex items-center gap-2 rounded-[10px] bg-white/[0.04] px-3 py-2 text-[13px] text-[#b0b4ba]">
          <ShieldCheck size={15} className="shrink-0 text-[#4ade80]" />
          {clear.length === 1
            ? 'No known IP matched.'
            : `${clear.length} images: no known IP matched.`}
        </p>
      )}

      {flagged.flatMap((scan) =>
        (scan.findings ?? []).map((finding, position) => (
          <div
            key={`${scan.assetId}-${position}`}
            className="rounded-[10px] border border-[#ffb454]/25 bg-[#ffb454]/[0.08] px-3 py-2"
          >
            <p className="flex items-center gap-2 text-[13px] font-medium text-[#edeef0]">
              <AlertTriangle size={14} className="shrink-0 text-[#ffb454]" />
              {finding.title}
              <span className="rounded-[6px] bg-white/[0.08] px-1.5 py-0.5 text-[11px] font-normal text-[#9ba1a6]">
                {KIND_LABEL[finding.kind]} · {finding.confidence}
              </span>
            </p>
            {finding.note && (
              <p className="mt-1 pl-6 text-[12px] text-[#9ba1a6]">
                {finding.note}
              </p>
            )}
          </div>
        ))
      )}

      {failed.length > 0 && (
        <p className="rounded-[10px] bg-[#ff6b81]/10 px-3 py-2 text-[13px] text-[#ff9aa9]">
          {failed.length === 1
            ? "One image couldn't be checked — you weren't charged for it."
            : `${failed.length} images couldn't be checked — you weren't charged for those.`}
        </p>
      )}
    </div>
  );
}
