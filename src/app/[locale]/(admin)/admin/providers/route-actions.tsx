'use client';

import { useRouter } from 'next/navigation';
import { useTransition, useState } from 'react';

import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Switch } from '@/shared/components/ui/switch';

function patchRoute(body: Record<string, unknown>): Promise<unknown> {
  return fetch('/api/admin/providers/routes', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).then((res) => res.json());
}

export function RouteActions({ route }: { route: { id: string } }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (
    key: string,
    action: () => Promise<unknown>
  ) => {
    setBusy(key);
    try {
      const res = (await action()) as { code?: number; message?: string };
      if (res?.code !== 0) {
        // 用轻量提示;失败信息走 console,不引入 toast 依赖。
        console.error('provider route mutation failed', res);
      }
      startTransition(() => router.refresh());
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <Switch
        checked={(route as any).enabled}
        disabled={pending || busy !== null}
        onCheckedChange={(checked) =>
          run(`toggle-${route.id}`, () =>
            patchRoute({ action: 'set-enabled', id: route.id, enabled: checked })
          )
        }
        aria-label={(route as any).enabled ? 'Disable route' : 'Enable route'}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={pending || busy !== null}
        onClick={() => {
          if (!confirm('Delete this route? Disable it first if you only want to pause traffic.')) {
            return;
          }
          run(`delete-${route.id}`, () =>
            patchRoute({ action: 'delete', id: route.id })
          );
        }}
      >
        Delete
      </Button>
    </div>
  );
}

export function PriorityEditor({ route }: { route: { id: string } }) {
  const router = useRouter();
  const [value, setValue] = useState(String((route as any).priority ?? 100));
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const priority = Number.parseInt(value, 10);
    if (!Number.isInteger(priority) || priority < 0) return;
    setBusy(true);
    try {
      await fetch('/api/admin/providers/routes', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'set-priority', id: route.id, priority }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-1">
      <Input
        className="h-7 w-16 text-xs"
        value={value}
        disabled={busy}
        onChange={(e) => setValue(e.target.value)}
      />
      <Button size="sm" variant="ghost" disabled={busy} onClick={save}>
        Save
      </Button>
    </div>
  );
}
