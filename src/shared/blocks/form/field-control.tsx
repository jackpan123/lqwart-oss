'use client';

import type { ControllerRenderProps, FieldValues } from 'react-hook-form';

import { ImageUploader, type ImageUploaderValue } from '@/shared/blocks/common/image-uploader';
import { Checkbox } from '@/shared/components/ui/checkbox';
import { Input } from '@/shared/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select';
import { Switch } from '@/shared/components/ui/switch';
import { Textarea } from '@/shared/components/ui/textarea';
import type { FormField } from '@/shared/types/blocks/form';

import { isMultiImage, toStringList } from './schema';

/** Accessibility props injected by the surrounding <FormControl>. */
type SlotProps = { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean };

type Props = SlotProps & {
  field: FormField;
  control: ControllerRenderProps<FieldValues, string>;
};

/** The input element for one config-driven form field. */
export function FieldControl({ field, control, ...slot }: Props) {
  const attributes = field.attributes ?? {};

  switch (field.type) {
    case 'textarea':
      return (
        <Textarea
          {...slot}
          name={control.name}
          ref={control.ref}
          value={control.value ?? ''}
          onChange={control.onChange}
          onBlur={control.onBlur}
          placeholder={field.placeholder}
          {...attributes}
        />
      );

    case 'select':
      return (
        <Select value={control.value ?? ''} onValueChange={control.onChange} {...attributes}>
          <SelectTrigger {...slot} className="w-full" onBlur={control.onBlur}>
            <SelectValue placeholder={field.placeholder} />
          </SelectTrigger>
          <SelectContent>
            {(field.options ?? []).map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );

    case 'switch':
      return <Switch {...slot} checked={Boolean(control.value)} onCheckedChange={control.onChange} />;

    case 'checkbox': {
      const selected = toStringList(control.value);
      return (
        <div {...slot} role="group" className="flex flex-col gap-4 py-2">
          {(field.options ?? []).map((option) => (
            <label key={option.value} className="flex cursor-pointer items-start gap-3">
              <Checkbox
                checked={selected.includes(option.value)}
                onCheckedChange={(checked) =>
                  control.onChange(
                    checked === true
                      ? [...selected, option.value]
                      : selected.filter((value) => value !== option.value)
                  )
                }
              />
              <span className="grid gap-1">
                <span className="text-sm leading-none font-medium">{option.title}</span>
                {option.description ? (
                  <span className="text-muted-foreground text-sm">{option.description}</span>
                ) : null}
              </span>
            </label>
          ))}
        </div>
      );
    }

    case 'upload_image': {
      const multiple = isMultiImage(field);
      return (
        <div {...slot}>
          <ImageUploader
            allowMultiple={multiple}
            maxImages={Number(field.metadata?.max ?? 1)}
            maxSizeMB={Number(field.metadata?.maxSizeMB ?? 10)}
            emptyHint={field.placeholder}
            defaultPreviews={toStringList(control.value)}
            onChange={(items: ImageUploaderValue[]) => {
              const urls = items.filter((i) => i.status === 'uploaded' && i.url).map((i) => i.url as string);
              control.onChange(multiple ? urls : (urls[0] ?? ''));
            }}
          />
        </div>
      );
    }

    default:
      return (
        <Input
          {...slot}
          type={field.type ?? 'text'}
          name={control.name}
          ref={control.ref}
          value={control.value ?? ''}
          onChange={control.onChange}
          onBlur={control.onBlur}
          placeholder={field.placeholder}
          {...attributes}
        />
      );
  }
}
