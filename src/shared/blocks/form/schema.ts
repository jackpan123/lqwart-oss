import { z } from 'zod';

import type { FormField } from '@/shared/types/blocks/form';

/** Validation message builders, normally backed by the `common.form` translations. */
export interface FormMessages {
  required: (field: string) => string;
  number: (field: string) => string;
  min: (field: string, min: number) => string;
  max: (field: string, max: number) => string;
  minLength: (field: string, min: number) => string;
  maxLength: (field: string, max: number) => string;
  email: (field: string) => string;
}

export const englishMessages: FormMessages = {
  required: (f) => `${f} is required`,
  number: (f) => `${f} must be a number`,
  min: (f, n) => `${f} must be at least ${n}`,
  max: (f, n) => `${f} must be at most ${n}`,
  minLength: (f, n) => `${f} needs at least ${n} characters`,
  maxLength: (f, n) => `${f} allows at most ${n} characters`,
  email: (f) => `${f} must be a valid email address`,
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Upload fields that keep several images hold a list instead of one URL. */
export const isMultiImage = (field: FormField) =>
  field.type === 'upload_image' && Number(field.metadata?.max ?? 1) > 1;

const holdsList = (field: FormField) => field.type === 'checkbox' || isMultiImage(field);

const isTruthy = (v: unknown) => v === true || v === 'true' || v === 1 || v === '1';

/** Accepts arrays, JSON array strings, or comma-separated strings. */
export function toStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map(String);
  } catch {
    // fall through to comma splitting
  }
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function fieldSchema(field: FormField, msg: FormMessages): z.ZodType {
  const label = field.title ?? field.name ?? '';
  const rules = field.validation ?? {};
  const custom = rules.message;

  if (field.type === 'switch') return z.boolean();

  if (holdsList(field)) {
    const list = z.array(z.string());
    return rules.required ? list.min(1, custom ?? msg.required(label)) : list;
  }

  if (field.type === 'number') {
    return z.union([z.number(), z.string()]).superRefine((raw, ctx) => {
      const issue = (message: string) => ctx.addIssue({ code: 'custom', message: custom ?? message });
      if (raw === '' || raw === null || raw === undefined) {
        if (rules.required) issue(msg.required(label));
        return;
      }
      const n = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(n)) return issue(msg.number(label));
      if (rules.min !== undefined && n < rules.min) return issue(msg.min(label, rules.min));
      if (rules.max !== undefined && n > rules.max) return issue(msg.max(label, rules.max));
    });
  }

  return z.string().superRefine((text, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: 'custom', message: custom ?? message });
    if (!text) {
      if (rules.required) issue(msg.required(label));
      return;
    }
    if (rules.min && text.length < rules.min) return issue(msg.minLength(label, rules.min));
    if (rules.max && text.length > rules.max) return issue(msg.maxLength(label, rules.max));
    if (rules.email && !EMAIL.test(text)) return issue(msg.email(label));
  });
}

export function buildFormSchema(fields: FormField[], msg: FormMessages = englishMessages) {
  const shape: Record<string, z.ZodType> = {};
  for (const field of fields) {
    if (field.name) shape[field.name] = fieldSchema(field, msg);
  }
  return z.object(shape);
}

/** Starting values: the record's value, else the field default, normalised per field type. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function initialValues(fields: FormField[], data?: Record<string, any>) {
  const values: Record<string, unknown> = {};
  for (const field of fields) {
    if (!field.name) continue;
    const raw = data?.[field.name] ?? field.value;
    if (field.type === 'switch') values[field.name] = isTruthy(raw);
    else if (holdsList(field)) values[field.name] = toStringList(raw);
    else if (raw === undefined || raw === null) values[field.name] = '';
    else if (typeof raw === 'object') values[field.name] = JSON.stringify(raw, null, 2);
    else values[field.name] = String(raw);
  }
  return values;
}

/** Server actions receive FormData; lists travel as JSON strings. */
export function toFormData(values: Record<string, unknown>): FormData {
  const body = new FormData();
  for (const [key, value] of Object.entries(values)) {
    body.append(key, Array.isArray(value) ? JSON.stringify(value) : String(value ?? ''));
  }
  return body;
}
