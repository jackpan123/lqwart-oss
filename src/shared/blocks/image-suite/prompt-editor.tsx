'use client';

/**
 * 原来的 `<textarea>`。
 *
 * 同一段 1680 字提示词灌进 create-image/nano-banana-2 两边:
 *
 * |---|---|---|
 * | 元素 | `.tiptap.ProseMirror` div | `<textarea>` |
 * | 灌入后 | 100 → **660px**,卡片撑到 862、表单 1165 | 恒 **122px** |
 * | 谁滚 | 左栏容器(683 可视 / 1165 内容) | 框子自己内滚 |
 *
 * 差别是**替换元素**:`<textarea>` 的 min-content 高度恒等于它的
 * `min-height`,内容再多也不长,于是整条 flex 链算完正好等于容器高度,左栏
 * 那条 `overflow-y-auto` 一辈子没有可滚的余量;`contenteditable` 的 div
 * min-content 就是内容高度,撑得动祖先链,滚动自然落到左栏。
 *
 * ## 刻意只装四个扩展
 *
 * 无加粗斜体)。所以这里只要 Document/Paragraph/Text/Placeholder —— 提交
 * 契约仍是一根 `string`,富文本能力一项都不引入。少一个扩展就少一条
 * 「用户粘进来的格式被静默带进 prompt」的路。
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import { Document } from '@tiptap/extension-document';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Text } from '@tiptap/extension-text';
import { CharacterCount, Placeholder } from '@tiptap/extensions';
import { EditorContent, useEditor } from '@tiptap/react';

import {
  cameraPresetExtension,
  type PromptCameraPresetConfig,
} from './prompt-camera-preset';
import {
  REFERENCE_MENTION_RE,
  referenceMentionExtension,
  splitReferenceMentions,
  type PromptReferenceConfig,
  type PromptReferenceOption,
} from './prompt-reference-mention';

/** 段落之间读回来的分隔符 —— 与旧 textarea 的 `\n` 语义对齐。 */
const BLOCK_SEPARATOR = '\n';

/**
 * `string` → ProseMirror 文档。按 `\n` 拆段落;空行给一个空 paragraph,
 *
 * 走 JSON 而不是 HTML 字符串:用户提示词里带 `<` 是家常便饭,拼 HTML 等于
 * 让内容自己决定文档结构。
 */
function toDoc(
  value: string,
  cameraMoveId?: string | null,
  mentionOptions?: readonly PromptReferenceOption[]
) {
  const paragraphs: Array<{
    type: 'paragraph';
    content?: Array<
      | { type: 'text'; text: string }
      | { type: 'cameraPreset'; attrs: { moveId: string } }
      | { type: 'referenceMention'; attrs: { label: string } }
    >;
  }> = value.split('\n').map((line) =>
    line.length > 0
      ? {
          type: 'paragraph',
          // `@image1` 这类字样在参考区有对应项时落成胶囊。
          content: splitReferenceMentions(line, mentionOptions),
        }
      : { type: 'paragraph' }
  );

  /*
   * 受控 moveId 初始化进文档时落在**末段末尾**:用户点相机是插在光标处(通常
   * 此前硬插在首段开头,同一份提示词在卡上和弹框里芯片位置不一样。
   */
  if (cameraMoveId) {
    const last = paragraphs[paragraphs.length - 1];
    last.content = [
      ...(last.content ?? []),
      { type: 'cameraPreset', attrs: { moveId: cameraMoveId } },
    ];
  }

  return {
    type: 'doc',
    content: paragraphs,
  };
}

const plainText = (editor: Editor) =>
  editor.getText({
    blockSeparator: BLOCK_SEPARATOR,
    textSerializers: {
      cameraPreset: () => '',
      referenceMention: ({ node }) => `@${node.attrs.label as string}`,
    },
  });

/**
 * 候选变了(加了图 / 删了图)之后文档要不要重排:正文里有能落成胶囊的字样,
 * 或有胶囊的标签已经不在候选里。两者都没有就别动 —— setContent 会把光标顶回文首。
 */
const mentionsOutOfSync = (
  editor: Editor,
  options: readonly PromptReferenceOption[]
): boolean => {
  const known = new Set(options.map((option) => option.label));
  let stale = false;
  editor.state.doc.descendants((node) => {
    if (stale) return false;
    if (node.type.name === 'referenceMention') {
      if (!known.has(node.attrs.label as string)) stale = true;
    } else if (node.isText && node.text) {
      for (const match of node.text.matchAll(REFERENCE_MENTION_RE)) {
        if (known.has(match[1])) {
          stale = true;
          break;
        }
      }
    }
    return !stale;
  });
  return stale;
};

interface CameraPresetPosition {
  moveId: string | null;
  pos: number;
}

const cameraPresetNodes = (editor: Editor): CameraPresetPosition[] => {
  const nodes: CameraPresetPosition[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'cameraPreset') {
      nodes.push({ moveId: node.attrs.moveId as string | null, pos });
    }
  });
  return nodes;
};

const knownCameraMoveId = (
  config: PromptCameraPresetConfig | undefined,
  moveId: string | null | undefined = config?.moveId
): string | null =>
  config && moveId && config.moves.some((move) => move.id === moveId)
    ? moveId
    : null;

export function PromptEditor({
  value,
  onChange,
  placeholder,
  ariaLabel,
  minHeight = 122,
  className = '',
  maxLength,
  testId,
  onFocus,
  onBlur,
  autoFocus = false,
  cameraPreset,
  referenceMentions,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  minHeight?: number;
  /** 追加到可写区的类名(字号/行高/配色由宿主给,与旧 textarea 一致)。 */
  className?: string;
  /** 字数上限(接旧 textarea 的 `maxLength`;voice-over 那面是 5,000)。 */
  maxLength?: number;
  /** 挂到可写区上的 `data-testid`(接旧 textarea 上的同名属性)。 */
  testId?: string;
  onFocus?: () => void;
  onBlur?: () => void;
  /** 弹层等显式请求时,编辑器就绪后把光标放到正文开头。 */
  autoFocus?: boolean;
  cameraPreset?: PromptCameraPresetConfig;
  /**
   * 参考区当前的引用候选:给了就装 `@` 提及扩展 ——
   * 打 `@` 弹候选、`@image1` 字样落成胶囊;候选为空时 `@` 是普通字符。
   */
  referenceMentions?: PromptReferenceConfig;
}) {
  /*
   * placeholder 与 onChange 走 ref:两者都会随宿主每次 render 换新引用,
   * 直接进 useEditor 的依赖会把编辑器整个重建 —— 重建即丢光标与撤销栈,
   * 表现是「打一个字光标跳回开头」。
   */
  const placeholderRef = useRef(placeholder);
  placeholderRef.current = placeholder;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onFocusRef = useRef(onFocus);
  onFocusRef.current = onFocus;
  const onBlurRef = useRef(onBlur);
  onBlurRef.current = onBlur;
  const cameraPresetRef = useRef(cameraPreset);
  // eslint-disable-next-line react-hooks/refs -- TipTap callbacks must see this render's controlled config without rebuilding the editor.
  cameraPresetRef.current = cameraPreset;
  const reportedCameraMoveRef = useRef(cameraPreset?.moveId ?? null);
  // eslint-disable-next-line react-hooks/refs -- External controlled replacements are already reported and must not feed back through onUpdate.
  reportedCameraMoveRef.current = cameraPreset?.moveId ?? null;
  const notifyCameraMove = useCallback((moveId: string | null) => {
    const config = cameraPresetRef.current;
    if (!config || reportedCameraMoveRef.current === moveId) return;
    reportedCameraMoveRef.current = moveId;
    config.onChange(moveId);
  }, []);
  const getNodeViewConfig = useCallback(() => {
    const config = cameraPresetRef.current;
    return config ? { ...config, onChange: notifyCameraMove } : undefined;
  }, [notifyCameraMove]);
  const cameraPresetEnabled = Boolean(cameraPreset);
  const initialCameraMoveId = knownCameraMoveId(cameraPreset);
  const referenceMentionsRef = useRef(referenceMentions);
  // eslint-disable-next-line react-hooks/refs -- TipTap callbacks must see this render's options without rebuilding the editor.
  referenceMentionsRef.current = referenceMentions;
  const getReferenceMentions = useCallback(
    () => referenceMentionsRef.current,
    []
  );
  const referenceMentionsEnabled = Boolean(referenceMentions);
  const mentionOptions = referenceMentions?.options;

  /*
   * 扩展数组每次 render 新建一个引用会重建编辑器 —— 只认 maxLength 这一个
   * 真会改变 schema 行为的入参。
   */
  const extensions = useMemo(
    () => [
      Document,
      Paragraph,
      Text,
      Placeholder.configure({ placeholder: () => placeholderRef.current }),
      ...(maxLength ? [CharacterCount.configure({ limit: maxLength })] : []),
      ...(cameraPresetEnabled
        ? [
            // eslint-disable-next-line react-hooks/refs -- TipTap stores this lazy getter; it is not invoked during React render.
            cameraPresetExtension(getNodeViewConfig),
          ]
        : []),
      ...(referenceMentionsEnabled
        ? [referenceMentionExtension(getReferenceMentions)]
        : []),
    ],
    [
      cameraPresetEnabled,
      getNodeViewConfig,
      maxLength,
      referenceMentionsEnabled,
      getReferenceMentions,
    ]
  );

  const editor = useEditor(
    {
      /*
       * Next.js 会把客户端组件也在服务端渲染一遍;不关这一刀,首屏 HTML 里
       * 会带上编辑器 DOM,hydration 必然对不上(TipTap 官方 Next.js 指南)。
       */
      immediatelyRender: false,
      extensions,
      content: toDoc(value, initialCameraMoveId, mentionOptions),
      editorProps: {
        attributes: {
          'aria-label': ariaLabel,
          role: 'textbox',
          'aria-multiline': 'true',
          class: `w-full outline-none ${className}`,
          style: `min-height:${minHeight}px`,
          ...(testId ? { 'data-testid': testId } : {}),
        },
      },
      onUpdate: ({ editor: instance }) => {
        onChangeRef.current(plainText(instance));

        const config = cameraPresetRef.current;
        if (!config) return;

        const currentMoveId =
          cameraPresetNodes(instance)
            .map((node) => knownCameraMoveId(config, node.moveId))
            .find((moveId) => moveId !== null) ?? null;

        if (currentMoveId !== config.moveId) {
          notifyCameraMove(currentMoveId);
        }
      },
      onFocus: () => onFocusRef.current?.(),
      onBlur: () => onBlurRef.current?.(),
    },
    [extensions]
  );

  useEffect(() => {
    if (!editor || !autoFocus) return;
    editor.commands.focus('start', { scrollIntoView: false });
  }, [autoFocus, editor]);

  /*
   * 受控回灌(Recreate 预填、Enhance 改写、清空钮 …)。**只在真不同时**
   * setContent:相等时也灌会把光标顶回文首,而宿主每次 onChange 都会把同一
   * 个串原样传回来 —— 那就是每敲一个字光标跳一次。
   */
  useEffect(() => {
    if (!editor) return;
    const current = plainText(editor);
    if (current !== value) {
      editor.commands.setContent(
        toDoc(value, undefined, referenceMentionsRef.current?.options),
        { emitUpdate: false }
      );
    }
  }, [editor, value]);

  /*
   * Placeholder 插件的装饰只在派发事务时重算(ProseMirror 的
   * `props.decorations` 只在 view.updateState 时被调用)。上面那条 value 同步
   * effect 在「编辑器已空、目标值也空」时不会派发任何事务,所以单独 toggle
   * placeholder(不改 value)时占位文字会停在旧值上。这里派发一个不改文档、
   * 不进撤销栈的空事务,只为触发装饰重算 —— 不会有 docChanged,因此不会
   * emit "update"(不触发 onChange),也不会移动光标。
   */
  useEffect(() => {
    if (!editor) return;
    editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false));
  }, [editor, placeholder]);

  /*
   * 引用候选变了:正文里的 `@image1` 字样要落成胶囊、失去对应项的
   * 胶囊要回到文字。只在真需要时重排 —— 光标会被顶回文首,别为一次无关的
   * 候选刷新付这个代价。
   */
  useEffect(() => {
    if (!editor || !mentionOptions) return;
    if (!mentionsOutOfSync(editor, mentionOptions)) return;
    const moveId = knownCameraMoveId(cameraPresetRef.current);
    editor.commands.setContent(
      toDoc(plainText(editor), moveId, mentionOptions),
      { emitUpdate: false }
    );
  }, [editor, mentionOptions]);

  useEffect(() => {
    if (!editor || !cameraPreset) return;

    const nodes = cameraPresetNodes(editor);
    const desiredMoveId = knownCameraMoveId(cameraPreset);

    if (!desiredMoveId) {
      for (const node of nodes.reverse()) {
        editor.commands.deleteRange({ from: node.pos, to: node.pos + 1 });
      }
      return;
    }

    if (!nodes[0]) {
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled || editor.isDestroyed) return;
        const latestConfig = cameraPresetRef.current;
        const latestMoveId = knownCameraMoveId(latestConfig);
        if (!latestMoveId) return;
        if (cameraPresetNodes(editor).length > 0) return;

        editor.commands.insertContent({
          type: 'cameraPreset',
          attrs: { moveId: latestMoveId },
        });
      });
      return () => {
        cancelled = true;
      };
    }

    if (nodes[0].moveId === desiredMoveId && nodes.length === 1) {
      return;
    }

    editor.commands.command(({ tr }) => {
      tr.setNodeMarkup(nodes[0].pos, undefined, { moveId: desiredMoveId });
      for (const duplicate of nodes.slice(1).reverse()) {
        tr.delete(duplicate.pos, duplicate.pos + 1);
      }
      return true;
    });
  }, [cameraPreset, editor, value]);

  return <EditorContent editor={editor} className="min-h-0 w-full flex-1" />;
}
