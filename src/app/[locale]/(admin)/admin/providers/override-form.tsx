'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/shared/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/shared/components/ui/select';

export interface OverrideFormData {
  toolSlugs: string[];
  models: { id: string; displayName: string }[];
  providers: { slug: string; label: string }[];
}

/**
 * 「跟随模型默认路由」这一项的哨兵值。
 *
 * ⚠️ 不能写成 `value=""` —— Radix 把空串保留给「清除选择、回落 placeholder」,
 * `<SelectItem value="">` 会在渲染时直接抛 `A <Select.Item /> must have a
 * value prop that is not an empty string`。这不是 SSR 错误(Worker 照样返
 * 200),是客户端水合时炸掉整棵 React 树,页面显示 “This page couldn't load”
 * —— 上线当天这一页就是这么全白的,而构建/部署/typecheck 全绿。
 *
 * 提交时映射回 undefined(见 submit),对后端语义仍是「不带 providerSlug」。
 */
const FOLLOW_MODEL_ROUTING = '__default__';

export function OverrideForm({ data }: { data: OverrideFormData }) {
  const router = useRouter();
  const [tool, setTool] = useState('');
  const [model, setModel] = useState('');
  const [provider, setProvider] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!tool || !model) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/providers/overrides', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          toolSlug: tool,
          canonicalModelId: model,
          providerSlug:
            provider && provider !== FOLLOW_MODEL_ROUTING ? provider : undefined,
        }),
      });
      await res.json();
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-6 flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">Tool</span>
        <Select value={tool} onValueChange={setTool}>
          <SelectTrigger className="w-44">
            <SelectValue placeholder="select tool" />
          </SelectTrigger>
          <SelectContent>
            {data.toolSlugs.map((slug) => (
              <SelectItem key={slug} value={slug}>
                {slug}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">Model</span>
        <Select value={model} onValueChange={setModel}>
          <SelectTrigger className="w-56">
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
          <SelectTrigger className="w-44">
            <SelectValue placeholder="default routing" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={FOLLOW_MODEL_ROUTING}>
              Default (model routing)
            </SelectItem>
            {data.providers.map((p) => (
              <SelectItem key={p.slug} value={p.slug}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button disabled={busy || !tool || !model} onClick={submit}>
        Save
      </Button>
    </div>
  );
}

export function OverrideDelete({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={async () => {
        if (
          !confirm('Remove this override and return to model default routing?')
        ) {
          return;
        }
        setBusy(true);
        try {
          await fetch(`/api/admin/providers/overrides?id=${id}`, {
            method: 'DELETE',
          });
          router.refresh();
        } finally {
          setBusy(false);
        }
      }}
    >
      Remove
    </Button>
  );
}
