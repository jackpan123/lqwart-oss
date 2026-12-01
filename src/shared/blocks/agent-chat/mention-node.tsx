'use client';

/**
 * Director composer 的 @ 引用 pill(批②):TipTap 原子行内节点,照
 * image-suite/prompt-camera-preset.tsx 的先例(inline atom + React
 * NodeView + Backspace/Delete 原子删除),砍掉它的换选 listbox ——
 *
 * 发送契约:节点 attrs {kind, refId, label} 由 composer 收口成
 * AgentChatReference[];`renderText` 返回 `@label`,正文里引用位置
 * 与人读到的一致(服务端另附 [Referenced items] 附录带 id)。
 */
import { Node as TiptapNode } from '@tiptap/core';
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from '@tiptap/react';
import {
  Box,
  Clapperboard,
  Film,
  Image as ImageIcon,
  User,
} from 'lucide-react';

import type { AgentChatReference } from '@/shared/contracts/agent-chat';

export type AgentMentionKind = AgentChatReference['kind'];

const KIND_ICON: Record<AgentMentionKind, typeof Film> = {
  scene: Film,
  shot: Clapperboard,
  asset: ImageIcon,
  entity: User,
};

const FALLBACK_ICON = Box;

function MentionNodeView({ node }: ReactNodeViewProps) {
  const kind = (node.attrs.kind ?? 'asset') as AgentMentionKind;
  const label = String(node.attrs.label ?? '');
  const Icon = KIND_ICON[kind] ?? FALLBACK_ICON;

  return (
    <NodeViewWrapper
      as="span"
      data-director-mention
      contentEditable={false}
      className="inline-flex align-middle"
    >
      <span className="mx-1 inline-flex h-[1.54em] max-w-[16em] cursor-default items-center overflow-hidden rounded-[0.3em] bg-white/[0.08] align-middle text-[#d5d7da] select-none">
        <span className="flex size-[1.54em] shrink-0 items-center justify-center overflow-hidden rounded-[0.3em] bg-white/[0.05]">
          <Icon size={12} />
        </span>
        {/* 整体删除由下面的 addKeyboardShortcuts 负责:pill 在
            contentEditable={false} 里没有可聚焦元素,挂在这个 span 上的
            onKeyDown 永远不会触发(对抗审查判定为死代码,已移除)。 */}
        <span className="truncate px-1.5">@{label}</span>
      </span>
    </NodeViewWrapper>
  );
}

export const AgentMentionNode = TiptapNode.create({
  name: 'directorMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      kind: { default: 'asset' },
      refId: { default: '' },
      label: { default: '' },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-director-mention]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', { ...HTMLAttributes, 'data-director-mention': '' }];
  },
  renderText({ node }) {
    return `@${node.attrs.label ?? ''}`;
  },
  addKeyboardShortcuts() {
    /* Backspace/Delete 紧邻节点时整体删除(cameraPreset 同款,不半删)。 */
    const removeAdjacent = (direction: 'backward' | 'forward') => () => {
      const { selection } = this.editor.state;
      if (!selection.empty) return false;
      const adjacent =
        direction === 'backward'
          ? selection.$from.nodeBefore
          : selection.$from.nodeAfter;
      if (adjacent?.type.name !== this.name) return false;
      const from =
        direction === 'backward'
          ? selection.from - adjacent.nodeSize
          : selection.from;
      return this.editor.commands.command(({ dispatch, tr }) => {
        if (dispatch) tr.delete(from, from + adjacent.nodeSize);
        return true;
      });
    };
    return {
      Backspace: removeAdjacent('backward'),
      Delete: removeAdjacent('forward'),
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(MentionNodeView);
  },
});

/** 编辑器文档 → 引用清单(去重:同 kind+id 只报一次)。 */
export function collectMentions(doc: {
  descendants: (fn: (node: unknown) => void) => void;
}): AgentChatReference[] {
  const seen = new Set<string>();
  const refs: AgentChatReference[] = [];
  doc.descendants((node) => {
    const n = node as {
      type?: { name?: string };
      attrs?: { kind?: string; refId?: string; label?: string };
    };
    if (n.type?.name !== 'directorMention') return;
    const kind = (n.attrs?.kind ?? 'asset') as AgentMentionKind;
    const refId = n.attrs?.refId ?? '';
    const label = n.attrs?.label ?? '';
    if (!refId || !label) return;
    const key = `${kind}:${refId}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ kind, id: refId, label });
  });
  return refs;
}
