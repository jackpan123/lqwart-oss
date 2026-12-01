'use client';

/**
 * 定义驱动的**字段渲染器**(一期白名单)。
 *
 * 这个文件是「库里的一行数据」与「浏览器里的一个控件」之间唯一的那道闸,所以它
 * 只做一件事:按 **kind + rendererKey 两个键**去查一张写死在代码里的表。
 *
 * 三条硬纪律:
 *
 * ① **数据里没有一个字节会被当成标记**。label / 档位名 / 单位全部走文本节点,
 *   没有 `dangerouslySetInnerHTML`、没有从数据拼出来的 className、没有从数据取
 *   的回调名。定义最终是要能从数据库里改的 —— 那一天,任何一条「数据能变成
 *   HTML」的路径都是一个跨站脚本入口。
 *
 * ② **认不出来的 rendererKey 出一块死面板**(`data-renderer-error`),不猜、不
 *   降级到「看起来差不多」的那个控件。猜错的表现是用户在一个**语义不同**的控件
 *   上做了选择,而提交体照样成立 —— 那是最贵的一种错。契约里的
 *   `fallbackRendererKey` 是**服务端**降级件(见 runtime-target.ts 的两张表),
 *   不是让客户端偷偷换控件的许可。
 *
 * ③ **档位的可用性只有一个判据** —— `isChoiceOptionEnabled`,与 reducer 共用。
 *   渲染层自己判一次的话,「点得动的档位」与「reducer 认可的档位」会分叉。
 *
 * `media-upload` 在影子面上是**死件**:没有 `input[type=file]`,没有任何上传或
 * 提交路径。暗发布的面板一旦真能把文件传上去,它就不再是一个只读的影子了。
 */
import type {
  ChoiceFieldDefinition,
  DefinitionValue,
  FieldDefinition,
} from '@/shared/contracts/tool-definition';
import { Switch } from '@/shared/components/ui/switch';
import { Textarea } from '@/shared/components/ui/textarea';
import { cn } from '@/shared/lib/utils';

import { isChoiceOptionEnabled } from './use-definition-form';

/**
 * 一期真接得住的渲染器。**表在代码里、按 kind 收口** —— 一个 `choice` 字段挂上
 * `boolean-switch` 会在这里被判成「接不住」,而不是渲染出一个开关。
 *
 * `model-selector` / `mode-tabs` 是结构字段:它们由外壳自己摆(选择器是懒加载
 * 的独立块),不走这个组件。
 */
const RENDERERS = new Map<string, FieldDefinition['kind']>([
  ['prompt-textarea', 'prompt'],
  ['choice-segmented', 'choice'],
  ['choice-select', 'choice'],
  ['boolean-switch', 'boolean'],
  ['number-range', 'number'],
  ['media-upload', 'media'],
]);

const STRUCTURAL_KINDS = new Set<FieldDefinition['kind']>([
  'model-selector',
  'mode-tabs',
]);

/** 结构字段恒真(外壳自己摆);其余按 kind + rendererKey 双键查表。 */
export function isFieldRendererSupported(field: FieldDefinition): boolean {
  if (STRUCTURAL_KINDS.has(field.kind)) return true;
  return RENDERERS.get(field.rendererKey) === field.kind;
}

export interface DefinitionFieldProps {
  field: FieldDefinition;
  value: DefinitionValue | undefined;
  /** 当前模型面上的全部值 —— 档位级 `enabledWhen` 要在这组值上判。 */
  values: Readonly<Record<string, DefinitionValue>>;
  disabled?: boolean;
  onChange: (fieldId: string, value: DefinitionValue) => void;
}

const LABEL_CLASS = 'text-xs font-medium text-white/60';
const CONTROL_CLASS =
  'rounded-lg border border-white/10 bg-white/[0.04] text-sm text-white/90';

export function DefinitionField({
  field,
  value,
  values,
  disabled = false,
  onChange,
}: DefinitionFieldProps) {
  // 结构字段不由这里出:外壳有它自己的模型选择器/模式页签。
  if (STRUCTURAL_KINDS.has(field.kind)) return null;

  const inputId = `definition-field-${field.id}`;
  const labelId = `${inputId}-label`;
  const inline = field.kind === 'boolean';

  return (
    <div
      data-field={field.id}
      data-renderer={field.rendererKey}
      className={cn(
        'flex gap-2',
        inline ? 'items-center justify-between' : 'flex-col'
      )}
    >
      <label id={labelId} htmlFor={inputId} className={LABEL_CLASS}>
        {field.label}
      </label>
      <FieldControl
        field={field}
        inputId={inputId}
        labelId={labelId}
        value={value}
        values={values}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}

function FieldControl({
  field,
  inputId,
  labelId,
  value,
  values,
  disabled,
  onChange,
}: DefinitionFieldProps & { inputId: string; labelId: string }) {
  if (!isFieldRendererSupported(field)) {
    return <RendererError rendererKey={field.rendererKey} />;
  }

  switch (field.rendererKey) {
    case 'prompt-textarea':
      return (
        <Textarea
          id={inputId}
          data-field-input={field.id}
          className={cn(CONTROL_CLASS, 'min-h-[96px] resize-none px-3 py-2')}
          value={typeof value === 'string' ? value : ''}
          maxLength={field.kind === 'prompt' ? field.maxLength : undefined}
          disabled={disabled}
          onChange={(event) => onChange(field.id, event.target.value)}
        />
      );

    case 'choice-segmented':
      return field.kind === 'choice' ? (
        <div
          id={inputId}
          role="group"
          aria-labelledby={labelId}
          className="flex flex-wrap gap-1"
        >
          {field.options.map((option) => {
            const enabled = isChoiceOptionEnabled(option, values);
            const selected = option.value === value;
            return (
              <button
                key={option.id}
                type="button"
                data-option-value={String(option.value)}
                aria-pressed={selected}
                disabled={disabled || !enabled}
                onClick={() => onChange(field.id, option.value)}
                className={cn(
                  'rounded-full px-3 py-1 text-xs transition-colors',
                  selected
                    ? 'bg-white/90 text-black'
                    : 'bg-white/[0.06] text-white/70 hover:bg-white/[0.12]',
                  'disabled:cursor-not-allowed disabled:opacity-40'
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      ) : (
        <RendererError rendererKey={field.rendererKey} />
      );

    case 'choice-select':
      return field.kind === 'choice' ? (
        <select
          id={inputId}
          data-field-input={field.id}
          className={cn(CONTROL_CLASS, 'h-8 px-2')}
          value={scalarToInputValue(value)}
          disabled={disabled}
          onChange={(event) => {
            const picked = optionByInputValue(field, event.target.value);
            // 档位表里没有的字符串一律不写回(<select> 只能给字符串,而档位值
            // 可能是数字/布尔 —— 按字面量回查才不会把 4 写成 '4')。
            if (picked) onChange(field.id, picked.value);
          }}
        >
          {field.options.map((option) => (
            <option
              key={option.id}
              value={String(option.value)}
              disabled={!isChoiceOptionEnabled(option, values)}
            >
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <RendererError rendererKey={field.rendererKey} />
      );

    case 'boolean-switch':
      return (
        <Switch
          id={inputId}
          data-field-input={field.id}
          checked={value === true}
          disabled={disabled}
          onCheckedChange={(checked) => onChange(field.id, checked)}
        />
      );

    case 'number-range':
      return field.kind === 'number' ? (
        <div className="flex items-center gap-2">
          <input
            id={inputId}
            type="range"
            data-field-input={field.id}
            min={field.min}
            max={field.max}
            step={field.step}
            value={typeof value === 'number' ? value : field.defaultValue}
            disabled={disabled}
            onChange={(event) => {
              const next = Number.parseInt(event.target.value, 10);
              // 整数闸:契约里数量一律整数,半秒的视频不存在。
              if (Number.isInteger(next)) onChange(field.id, next);
            }}
            className="h-1 w-full accent-[#fb23c2]"
          />
          <output
            htmlFor={inputId}
            data-field-readout={field.id}
            className="min-w-10 text-right text-xs tabular-nums text-white/70"
          >
            {typeof value === 'number' ? value : field.defaultValue}
            {field.unit ?? ''}
          </output>
        </div>
      ) : (
        <RendererError rendererKey={field.rendererKey} />
      );

    case 'media-upload':
      return (
        <p
          data-media-placeholder={field.id}
          className="rounded-lg border border-dashed border-white/10 px-3 py-4 text-xs text-white/40"
        >
          uploads disabled in shadow preview
        </p>
      );

    default:
      // 上面那道 `isFieldRendererSupported` 已经把未知键挡在外面了;这一支是
      // 白名单与 switch 分叉时的兜底(改了表忘了加分支),照样出死面板。
      return <RendererError rendererKey={field.rendererKey} />;
  }
}

/** 认不出来的渲染器 —— 一块**没有交互**的面板,并且让外壳把 Generate 锁死。 */
function RendererError({ rendererKey }: { rendererKey: string }) {
  return (
    <p
      role="status"
      data-renderer-error={rendererKey}
      className="rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-xs text-amber-200/80"
    >
      No renderer for {rendererKey} in this build — the control is unavailable.
    </p>
  );
}

const scalarToInputValue = (value: DefinitionValue | undefined): string =>
  value === undefined || value === null || typeof value === 'object'
    ? ''
    : String(value);

const optionByInputValue = (
  field: ChoiceFieldDefinition,
  inputValue: string
): ChoiceFieldDefinition['options'][number] | undefined =>
  field.options.find((option) => String(option.value) === inputValue);
