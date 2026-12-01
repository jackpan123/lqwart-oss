'use client';

import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { useRouter } from '@/core/i18n/navigation';
import { SmartIcon } from '@/shared/blocks/common/smart-icon';
import { Button } from '@/shared/components/ui/button';
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Form as FormProvider,
} from '@/shared/components/ui/form';
import type { Form as FormConfig } from '@/shared/types/blocks/form';

import { FieldControl } from './field-control';
import { buildFormSchema, initialValues, toFormData, type FormMessages } from './schema';

function useFormMessages(): FormMessages {
  const t = useTranslations('common.form');
  return useMemo(
    () => ({
      required: (field) => t('required', { field }),
      number: (field) => t('number', { field }),
      min: (field, min) => t('min', { field, min }),
      max: (field, max) => t('max', { field, max }),
      minLength: (field, min) => t('min_length', { field, min }),
      maxLength: (field, max) => t('max_length', { field, max }),
      email: (field) => t('email', { field }),
    }),
    [t]
  );
}

/** Config-driven form that posts FormData to a server action. */
export function Form({ fields = [], data, passby, submit }: Partial<FormConfig>) {
  const t = useTranslations('common.form');
  const router = useRouter();
  const messages = useFormMessages();
  const [pending, setPending] = useState(false);
  const schema = useMemo(() => buildFormSchema(fields, messages), [fields, messages]);
  const form = useForm({ resolver: zodResolver(schema), defaultValues: initialValues(fields, data) });

  async function onSubmit(values: Record<string, unknown>) {
    if (!submit?.handler) return;
    setPending(true);
    try {
      const result = await submit.handler(toFormData(values), passby);
      if (!result) throw new Error(t('no_response'));
      if (result.message) {
        if (result.status === 'success') toast.success(result.message);
        else toast.error(result.message);
      }
      if (result.redirect_url) router.push(result.redirect_url);
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t('submit_failed'));
    } finally {
      setPending(false);
    }
  }

  const button = submit?.button;
  return (
    <FormProvider {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="w-full pb-2 md:max-w-xl">
        <div className="mb-6 space-y-6">
          {fields.map((item) =>
            item.name ? (
              <FormField
                key={item.name}
                control={form.control}
                name={item.name}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {item.title}
                      {item.validation?.required ? <span className="text-destructive ml-1">*</span> : null}
                    </FormLabel>
                    <FormControl>
                      <FieldControl field={item} control={field} />
                    </FormControl>
                    {item.tip ? <FormDescription dangerouslySetInnerHTML={{ __html: item.tip }} /> : null}
                    <FormMessage />
                  </FormItem>
                )}
              />
            ) : null
          )}
        </div>
        {button ? (
          <Button
            type="submit"
            variant={button.variant}
            size={button.size ?? 'sm'}
            disabled={pending}
            className="gap-2 font-semibold"
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : button.icon ? (
              <SmartIcon name={button.icon as string} className="size-4" />
            ) : null}
            {button.title}
          </Button>
        ) : null}
      </form>
    </FormProvider>
  );
}
