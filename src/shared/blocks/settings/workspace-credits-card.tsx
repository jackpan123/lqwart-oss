'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/shared/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/shared/components/ui/card';
import { Input } from '@/shared/components/ui/input';
import { Label } from '@/shared/components/ui/label';
import type { CreditSummary } from '@/shared/contracts/credits';

/**
 * 工作区积分池卡(团队工作区第二期,spec §4.6):池余额 / 个人余额 + 划拨表单。
 * 划入 = owner/admin,划出 = owner;member 只读。划拨后顶栏芯片走 AppContext
 * 的 refreshCredits —— 这里直接整页 reload 最省事(与切换工作区同一做法)。
 */
type View = {
  role: string;
  workspace: CreditSummary;
  personal: CreditSummary;
};

type Direction = 'in' | 'out';

export function WorkspaceCreditsCard({
  orgId,
  myRole,
}: {
  orgId: string;
  myRole?: string;
}) {
  const t = useTranslations('settings.workspace');
  const [view, setView] = useState<View | null>(null);
  const [amount, setAmount] = useState('');
  const [direction, setDirection] = useState<Direction>('in');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/workspace/credits?organizationId=${encodeURIComponent(orgId)}`,
        { cache: 'no-store' }
      );
      const json = (await res.json()) as { code: number; data?: View };
      if (json.code === 0 && json.data) setView(json.data);
    } catch {
      /* 读失败只留空态 */
    }
  }, [orgId]);

  useEffect(() => {
    void load();
  }, [load]);

  const canIn = myRole === 'owner' || myRole === 'admin';
  const canOut = myRole === 'owner';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const credits = Number(amount);
    if (!Number.isInteger(credits) || credits <= 0) {
      toast.error(t('credits.errors.INVALID_AMOUNT'));
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/workspace/credits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: orgId, credits, direction }),
      });
      const json = (await res.json()) as { code: number; message?: string };
      if (json.code !== 0) {
        const key = `credits.errors.${json.message ?? ''}`;
        toast.error(
          t.has(key) ? t(key) : json.message || t('errors.generic')
        );
        return;
      }
      toast.success(t('credits.done', { count: credits }));
      setAmount('');
      await load();
      // 顶栏芯片 / 其它页面的余额都按会话主体取,整页刷新最省事。
      window.setTimeout(() => window.location.reload(), 600);
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>{t('credits.title')}</CardTitle>
        <CardDescription>{t('credits.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!view ? (
          <div className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Balance
              label={t('credits.pool')}
              summary={view.workspace}
              availableLabel={t('credits.available')}
              heldLabel={t('credits.held', {
                count: view.workspace.heldCredits,
              })}
            />
            <Balance
              label={t('credits.personal')}
              summary={view.personal}
              availableLabel={t('credits.available')}
              heldLabel={t('credits.held', {
                count: view.personal.heldCredits,
              })}
            />
          </div>
        )}
        {canIn ? (
          <form onSubmit={submit} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
              <div className="space-y-2">
                <Label htmlFor="workspace-credits-amount">
                  {t('credits.amount')}
                </Label>
                <Input
                  id="workspace-credits-amount"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="100"
                />
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={direction === 'in' ? 'default' : 'outline'}
                  onClick={() => setDirection('in')}
                >
                  {t('credits.direction_in')}
                </Button>
                {canOut && (
                  <Button
                    type="button"
                    size="sm"
                    variant={direction === 'out' ? 'default' : 'outline'}
                    onClick={() => setDirection('out')}
                  >
                    {t('credits.direction_out')}
                  </Button>
                )}
              </div>
              <Button type="submit" size="sm" disabled={busy || !amount}>
                {busy && <Loader2 className="size-4 animate-spin" />}
                {t('credits.submit')}
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              {t('credits.expiry_note')} {t('credits.delete_note')}
            </p>
          </form>
        ) : (
          <p className="text-muted-foreground text-sm">{t('credits.readonly')}</p>
        )}
      </CardContent>
      <CardFooter className="bg-muted py-3 text-xs text-muted-foreground">
        {t('credits.delete_note')}
      </CardFooter>
    </Card>
  );
}

function Balance({
  label,
  summary,
  availableLabel,
  heldLabel,
}: {
  label: string;
  summary: CreditSummary;
  availableLabel: string;
  heldLabel: string;
}) {
  return (
    <div className="border-border rounded-lg border p-4">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">
        {summary.availableCredits.toLocaleString()}
        <span className="text-muted-foreground ml-1 text-xs font-normal">
          {availableLabel}
        </span>
      </div>
      {summary.heldCredits > 0 && (
        <div className="text-muted-foreground mt-1 text-xs">{heldLabel}</div>
      )}
    </div>
  );
}
