import type { Button } from './common';

export type FormFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'email'
  | 'password'
  | 'url'
  | 'select'
  | 'switch'
  | 'checkbox'
  | 'upload_image'
  | 'markdown_editor'
  | 'editor'
  | 'code_editor'
  | 'richtext_editor';

export interface FormFieldValidation {
  required?: boolean;
  min?: number;
  max?: number;
  email?: boolean;
  message?: string;
}

export interface FormField {
  name?: string;
  title?: string;
  type?: FormFieldType;
  placeholder?: string;
  /** Initial value when `data` has none. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  value?: any;
  /** Help text under the field (may contain simple HTML). */
  tip?: string;
  group?: string;
  options?: { title: string; value: string; description?: string | null }[];
  validation?: FormFieldValidation;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  attributes?: Record<string, any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  metadata?: Record<string, any>;
}

export type FormSubmitResult =
  | { status: 'success' | 'error'; message: string; redirect_url?: string }
  | undefined
  | void;

export interface FormSubmit {
  button?: Button;
  input?: FormField;
  action?: string;
  /** Server action receiving the form values as FormData (arrays JSON-encoded). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler?: (data: FormData, passby?: any) => Promise<FormSubmitResult>;
}

export interface Form {
  title?: string;
  description?: string;
  fields: FormField[];
  /** Current values keyed by field name. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data?: any;
  /** Opaque value passed back to the submit handler. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  passby?: any;
  submit?: FormSubmit;
}
