'use client';

import { useEffect, useRef } from 'react';
import { Node as TiptapNode, type JSONContent } from '@tiptap/core';
import { Document } from '@tiptap/extension-document';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Text } from '@tiptap/extension-text';
import { Slice } from '@tiptap/pm/model';
import { UndoRedo } from '@tiptap/extensions';
import { EditorContent, useEditor } from '@tiptap/react';

const Reference = TiptapNode.create({
  name: 'sceneReference',
  inline: true,
  group: 'inline',
  atom: true,
  addAttributes: () => ({
    index: { default: 1 },
    url: { default: '' },
    name: { default: '' },
  }),
  parseHTML: () => [{ tag: 'span[data-scene-reference]' }],
  renderHTML: ({ node }) => [
    'span',
    {
      'data-scene-reference': '',
      contenteditable: 'false',
      class:
        'mx-1 inline-flex items-center rounded bg-[#424331] px-1 align-middle text-[#e5e8b6]',
    },
    [
      'img',
      {
        src: node.attrs.url,
        alt: '',
        class: 'mr-1 inline-block h-5 w-5 rounded object-cover',
      },
    ],
    `@图${node.attrs.index}`,
  ],
  renderText: ({ node }) => `@图${node.attrs.index}`,
});
export function promptDocument(
  text: string,
  references: { url: string; name: string }[]
): JSONContent {
  return {
    type: 'doc',
    content: text.split('\n').map((line) => {
      const content: JSONContent[] = [];
      let end = 0;
      for (const match of line.matchAll(/@图(\d+)/g)) {
        if (match.index! > end)
          content.push({ type: 'text', text: line.slice(end, match.index) });
        const index = Number(match[1]);
        const ref = references[index - 1];
        content.push(
          ref
            ? { type: 'sceneReference', attrs: { index, ...ref } }
            : { type: 'text', text: match[0] }
        );
        end = match.index! + match[0].length;
      }
      if (end < line.length)
        content.push({ type: 'text', text: line.slice(end) });
      return { type: 'paragraph', content };
    }),
  };
}
/** Reference chips serialize to the same @图N text; no prompt rewriting or LLM call. */
export function StudioPromptEditor({
  value,
  onChange,
  references,
  label,
  expanded,
}: {
  value: string;
  onChange: (value: string) => void;
  references: { url: string; name: string }[];
  label: string;
  expanded: boolean;
}) {
  const change = useRef(onChange);
  change.current = onChange;
  const refs = useRef(references);
  refs.current = references;
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [Document, Paragraph, Text, Reference, UndoRedo],
    content: promptDocument(value, references),
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
        class:
          'min-h-28 px-1 text-[14px] leading-7 whitespace-pre-wrap outline-none [&_p]:m-0',
      },
      handlePaste: (view, event) => {
        const text = event.clipboardData?.getData('text/plain');
        if (text === undefined) return false;
        event.preventDefault();
        const doc = promptDocument(text, refs.current);
        const slice = view.state.schema.nodeFromJSON(doc).content;
        view.dispatch(view.state.tr.replaceSelection(new Slice(slice, 1, 1)));
        return true;
      },
    },
    onUpdate: ({ editor }) =>
      change.current(editor.getText({ blockSeparator: '\n' })),
  });
  const signature = JSON.stringify(references);
  const lastSignature = useRef(signature);
  useEffect(() => {
    if (
      editor &&
      (editor.getText({ blockSeparator: '\n' }) !== value ||
        signature !== lastSignature.current)
    ) {
      editor.commands.setContent(promptDocument(value, references), {
        emitUpdate: false,
      });
      lastSignature.current = signature;
    }
  }, [editor, value, signature]);
  return (
    <div
      className={`nowheel mt-3 overflow-y-auto ${expanded ? 'max-h-[48vh]' : 'max-h-[280px]'}`}
    >
      <EditorContent editor={editor} />
    </div>
  );
}
