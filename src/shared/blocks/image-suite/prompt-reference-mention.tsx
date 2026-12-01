'use client';

/**
 * 提示词里的 `@image1` / `@video1` / `@audio1` / `@logo` 引用胶囊(Text to Video
 *
 * - 参考区有东西时,编辑器里打 `@` 弹一列候选(16 缩略 + 标签 + 类型徽,
 *   `image` / `video` / `audio` / `logo`),选中落成一枚行内胶囊(16 缩略 +
 *   `@image1`);胶囊可点,再弹同一列候选换成别的引用。
 *   纯文本 `@image1`)。反过来,正文里已有的 `@image1` 字样在引用进来后自动
 *   相容:那次的面没有参考图)。
 *
 * 候选列表用 @tiptap/suggestion 驱动;胶囊用 ReactNodeViewRenderer。位置直接按
 * 光标 / 胶囊的 clientRect 走 `position: fixed`,不引 tippy。
 */
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Node as TiptapNode } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  ReactRenderer,
  type ReactNodeViewProps,
} from '@tiptap/react';
import Suggestion, {
  type SuggestionKeyDownProps,
  type SuggestionProps,
} from '@tiptap/suggestion';
import { AudioLines, ChevronDown, Video } from 'lucide-react';
import { createPortal } from 'react-dom';

export type PromptReferenceKind = 'image' | 'video' | 'audio' | 'logo';

export interface PromptReferenceOption {
  /** 不带 `@` 的标签:image1 / video2 / audio1 / logo。 */
  label: string;
  kind: PromptReferenceKind;
  url: string;
  /** 16 见方缩略;视频给首帧、音频给 null(画图标)。 */
  thumb: string | null;
}

export interface PromptReferenceConfig {
  options: readonly PromptReferenceOption[];
}

/** 正文里能被认成引用的字样(与参考瓦片的标签同一套词表)。 */
export const REFERENCE_MENTION_RE =
  /@(logo|image\d+|video\d+|audio\d+)(?![\w])/g;

/**
 * 把一行正文按引用字样切开:标签在候选里的落成胶囊节点,其余照旧是文本。
 */
export function splitReferenceMentions(
  text: string,
  options: readonly PromptReferenceOption[] | undefined
): Array<
  | { type: 'text'; text: string }
  | { type: 'referenceMention'; attrs: { label: string } }
> {
  if (!text) return [];
  if (!options || options.length === 0) return [{ type: 'text', text }];
  const known = new Set(options.map((option) => option.label));
  const out: Array<
    | { type: 'text'; text: string }
    | { type: 'referenceMention'; attrs: { label: string } }
  > = [];
  let cursor = 0;
  for (const match of text.matchAll(REFERENCE_MENTION_RE)) {
    const label = match[1];
    const at = match.index ?? 0;
    if (!known.has(label)) continue;
    if (at > cursor) out.push({ type: 'text', text: text.slice(cursor, at) });
    out.push({ type: 'referenceMention', attrs: { label } });
    cursor = at + match[0].length;
  }
  if (cursor < text.length)
    out.push({ type: 'text', text: text.slice(cursor) });
  return out;
}

interface ReferenceMentionOptions {
  getConfig: () => PromptReferenceConfig | undefined;
}

/* ------------------------------------------------------------------ *
 * 候选列表(打 `@` 时 / 点胶囊时共用)
 * ------------------------------------------------------------------ */

export interface ReferenceSuggestionListHandle {
  onKeyDown: (props: { event: KeyboardEvent }) => boolean;
}

function OptionThumb({ option }: { option: PromptReferenceOption }) {
  if (option.thumb) {
    return (
      <span className="relative size-4 shrink-0 overflow-hidden rounded-sm bg-[#d8f4f6]/[0.04]">
        {/* eslint-disable-next-line @next/next/no-img-element -- 用户素材缩略 */}
        <img
          src={option.thumb}
          alt=""
          className="absolute inset-0 size-full object-cover"
          loading="lazy"
        />
      </span>
    );
  }
  const Icon = option.kind === 'audio' ? AudioLines : Video;
  return (
    <span className="flex size-4 shrink-0 items-center justify-center rounded-sm bg-[#d8f4f6]/[0.08] text-[#b0b4ba]">
      <Icon size={10} />
    </span>
  );
}

const ReferenceSuggestionList = forwardRef<
  ReferenceSuggestionListHandle,
  {
    items: readonly PromptReferenceOption[];
    onSelect: (option: PromptReferenceOption) => void;
    style?: React.CSSProperties;
  }
>(function ReferenceSuggestionList({ items, onSelect, style }, ref) {
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [items]);
  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (items.length === 0) return false;
      if (event.key === 'ArrowUp') {
        setIndex((value) => (value + items.length - 1) % items.length);
        return true;
      }
      if (event.key === 'ArrowDown') {
        setIndex((value) => (value + 1) % items.length);
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        const hit = items[index];
        if (hit) onSelect(hit);
        return true;
      }
      return false;
    },
  }));
  if (items.length === 0) return null;
  return (
    <div
      role="dialog"
      aria-label="Reference suggestions"
      data-reference-suggestion
      style={style}
      className="z-[60] rounded-[16px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] p-2 shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)]"
    >
      <div
        role="listbox"
        className="flex max-h-[40vh] w-full max-w-[320px] min-w-[200px] flex-col gap-[2px] overflow-y-auto rounded-[12px]"
      >
        {items.map((option, at) => (
          <button
            key={option.label}
            type="button"
            role="option"
            aria-selected={at === index}
            onMouseEnter={() => setIndex(at)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelect(option)}
            className={`flex w-full cursor-pointer items-center gap-2 rounded-[8px] p-2 text-left text-[12px] leading-4 font-medium tracking-[0.05px] text-[#edeef0] transition-colors ${
              at === index ? 'bg-[#ddeaf8]/[0.08]' : ''
            }`}
          >
            <OptionThumb option={option} />
            <span className="max-w-[120px] min-w-0 truncate">
              {option.label}
            </span>
            <span className="ml-auto shrink-0 rounded-full bg-[#ddeaf8]/[0.08] px-1.5 py-0.5 text-[10px] font-medium text-[#b0b4ba] capitalize">
              {option.kind}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
});

/* ------------------------------------------------------------------ *
 * 胶囊
 * ------------------------------------------------------------------ */

function ReferenceMentionView({
  node,
  extension,
  updateAttributes,
}: ReactNodeViewProps) {
  const options = extension.options as ReferenceMentionOptions;
  const config = options.getConfig();
  const label = node.attrs.label as string;
  const option = config?.options.find((entry) => entry.label === label);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(
    null
  );

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    setAnchor({ left: rect.left, top: rect.bottom + 4 });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (buttonRef.current?.contains(target)) return;
      if (target?.closest('[data-reference-suggestion]')) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const items = config?.options ?? [];
  return (
    <NodeViewWrapper as="span" className="inline">
      <button
        ref={buttonRef}
        type="button"
        data-reference-mention={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex cursor-pointer items-center gap-1 rounded bg-[#d6e1ff]/[0.04] [box-decoration-break:clone] px-0.5 align-middle leading-4 text-[#b0b4ba]"
      >
        {option ? (
          <OptionThumb option={option} />
        ) : (
          <span className="size-4 shrink-0 rounded-sm bg-[#d8f4f6]/[0.08]" />
        )}
        <span data-notranslate="true">@{label}</span>
        <ChevronDown size={10} className="shrink-0 text-[#696e77]" />
      </button>
      {open &&
        anchor &&
        typeof document !== 'undefined' &&
        createPortal(
          <ReferenceSuggestionList
            items={items}
            style={{ position: 'fixed', left: anchor.left, top: anchor.top }}
            onSelect={(picked) => {
              updateAttributes({ label: picked.label });
              setOpen(false);
            }}
          />,
          document.body
        )}
    </NodeViewWrapper>
  );
}

/* ------------------------------------------------------------------ *
 * 节点 + suggestion 插件
 * ------------------------------------------------------------------ */

const ReferenceMentionNode = TiptapNode.create<ReferenceMentionOptions>({
  name: 'referenceMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions() {
    return { getConfig: () => undefined };
  },
  addAttributes() {
    return {
      label: {
        default: '',
        parseHTML: (element) =>
          element.getAttribute('data-reference-mention') ?? '',
        renderHTML: (attributes) => ({
          'data-reference-mention': attributes.label,
        }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-reference-mention]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ['span', HTMLAttributes, `@${node.attrs.label}`];
  },
  renderText({ node }) {
    return `@${node.attrs.label}`;
  },
  addNodeView() {
    return ReactNodeViewRenderer(ReferenceMentionView);
  },
  addProseMirrorPlugins() {
    const getConfig = () => this.options.getConfig();
    return [
      Suggestion<PromptReferenceOption>({
        editor: this.editor,
        pluginKey: new PluginKey('referenceMentionSuggestion'),
        char: '@',
        allowSpaces: false,
        // 参考区空着时 `@` 就是普通字符(prompt-editor 头注 08-23 那条实测)。
        allow: () => (getConfig()?.options.length ?? 0) > 0,
        items: ({ query }) => {
          const options = getConfig()?.options ?? [];
          const needle = query.trim().toLowerCase();
          return options.filter((option) =>
            option.label.toLowerCase().startsWith(needle)
          );
        },
        command: ({ editor, range, props }) => {
          editor
            .chain()
            .focus()
            .insertContentAt(range, [
              { type: 'referenceMention', attrs: { label: props.label } },
              { type: 'text', text: ' ' },
            ])
            .run();
        },
        render: () => {
          let renderer: ReactRenderer<ReferenceSuggestionListHandle> | null =
            null;
          const place = (props: SuggestionProps<PromptReferenceOption>) => {
            const rect = props.clientRect?.();
            if (!rect || !renderer) return;
            const element = renderer.element as HTMLElement;
            element.style.position = 'fixed';
            element.style.left = `${rect.left}px`;
            element.style.top = `${rect.bottom + 4}px`;
            element.style.zIndex = '60';
          };
          return {
            onStart: (props) => {
              renderer = new ReactRenderer(ReferenceSuggestionList, {
                props: {
                  items: props.items,
                  onSelect: (option: PromptReferenceOption) =>
                    props.command(option),
                },
                editor: props.editor,
              });
              document.body.appendChild(renderer.element);
              place(props);
            },
            onUpdate: (props) => {
              renderer?.updateProps({
                items: props.items,
                onSelect: (option: PromptReferenceOption) =>
                  props.command(option),
              });
              place(props);
            },
            onKeyDown: (props: SuggestionKeyDownProps) => {
              if (props.event.key === 'Escape') {
                renderer?.destroy();
                renderer?.element.remove();
                renderer = null;
                return true;
              }
              return renderer?.ref?.onKeyDown(props) ?? false;
            },
            onExit: () => {
              renderer?.destroy();
              renderer?.element.remove();
              renderer = null;
            },
          };
        },
      }),
    ];
  },
});

export function referenceMentionExtension(
  getConfig: () => PromptReferenceConfig | undefined
) {
  return ReferenceMentionNode.configure({ getConfig });
}
