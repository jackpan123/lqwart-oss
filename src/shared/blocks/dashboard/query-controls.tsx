'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

import { Input } from '@/shared/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/shared/components/ui/select';
import type { Filter, Search } from '@/shared/types/blocks/common';

/** Returns a function that sets (or clears) one query parameter and navigates. */
function useQueryParam(name: string) {
  const router = useRouter();
  const params = useSearchParams();
  return (value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(name, value);
    else next.delete(name);
    router.push(`?${next.toString()}`);
  };
}

/** Text search applied on Enter. */
export function QuerySearch({ search }: { search: Search }) {
  const [text, setText] = useState(search.value ?? '');
  const apply = useQueryParam(search.name);
  return (
    <Input
      type="text"
      className="w-full max-w-xs"
      placeholder={search.placeholder ?? ''}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && text !== (search.value ?? '')) apply(text);
      }}
    />
  );
}

/** Single-choice filter. */
export function QueryFilter({ filter }: { filter: Filter }) {
  const [selected, setSelected] = useState(filter.value ?? '');
  const apply = useQueryParam(filter.name);
  return (
    <Select
      value={selected}
      onValueChange={(value) => {
        if (value === filter.value) return;
        setSelected(value);
        apply(value);
      }}
    >
      <SelectTrigger className="w-[180px]">
        <SelectValue placeholder={filter.title} />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>{filter.title}</SelectLabel>
          {(filter.options ?? [])
            .filter((option) => option.value)
            .map((option) => (
              <SelectItem key={option.value} value={option.value as string}>
                {option.label}
              </SelectItem>
            ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
