'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/shared/components/ui/select';

export interface AddRouteFormData {
  models: { id: string; displayName: string }[];
  providers: { slug: string; label: string }[];
}

/**
 * 管理端「给模型新增一家供应商」表单(ADR 0006 §2.4 第 4 步的管理端形态):
 * 已有适配器的供应商无需发版,填行即接入。constraints 留空 = 不限能力;
 * '["t2i"]' = 只服务文生图。
 */
export function AddRouteForm({ data }: { data: AddRouteFormData }) {
  const router = useRouter();
  const [model, setModel] = useState('');
  const [provider, setProvider] = useState('');
  const [providerModelId, setProviderModelId] = useState('');
  const [priority, setPriority] = useState('60');
  const [constraints, setConstraints] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!model || !provider || !providerModelId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/providers/routes', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert',
          canonicalModelId: model,
          providerSlug: provider,
          providerModelId,
          priority: Number.parseInt(priority, 10) || 60,
          enabled: false,
          constraints: constraints.trim() || null,
        }),
      });
      const json = (await res.json()) as { code?: number; message?: string };
      if (json.code !== 0) {
        setError(json.message ?? 'upsert failed');
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-6 rounded-lg border p-4">
      <div className="mb-3 text-sm font-medium">
        Add route (new provider row for a model — starts disabled)
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">Model</span>
          <Select value={model} onValueChange={setModel}>
            <SelectTrigger className="w-52">
              <SelectValue placeholder="select model" />
            </SelectTrigger>
            <SelectContent>
              {data.models.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.displayName} ({m.id})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">Provider</span>
          <Select value={provider} onValueChange={setProvider}>
            <SelectTrigger className="w-48">
              <SelectValue placeholder="select provider" />
            </SelectTrigger>
            <SelectContent>
              {data.providers.map((p) => (
                <SelectItem key={p.slug} value={p.slug}>
                  {p.label} ({p.slug})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">Provider model id</span>
          <Input
            className="w-64"
            value={providerModelId}
            onChange={(e) => setProviderModelId(e.target.value)}
            placeholder="e.g. gemini-3-pro-image-preview"
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">Priority</span>
          <Input
            className="w-20"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">
            Constraints (optional)
          </span>
          <Input
            className="w-48"
            value={constraints}
            onChange={(e) => setConstraints(e.target.value)}
            placeholder='["t2i","i2i"]'
          />
        </div>
        <Button
          disabled={busy || !model || !provider || !providerModelId}
          onClick={submit}
        >
          Add
        </Button>
      </div>
      {error && <div className="mt-2 text-sm text-red-500">{error}</div>}
    </div>
  );
}
