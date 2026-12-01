'use client';

import { useState } from 'react';
import { Clapperboard, FileText, Film, ImageIcon, Music2 } from 'lucide-react';

import { useStudioCopy } from '@/shared/blocks/studio/studio-copy';
import type { CanvasNode } from '@/shared/contracts/director-canvas';

import { studioNodeContent, type StudioProjection } from './studio-types';

export function StudioAssets({
  nodes,
  source,
  selectedId,
  onSelect,
  compact,
}: {
  nodes: CanvasNode[];
  source: StudioProjection;
  selectedId: string | null;
  onSelect: (id: string) => void;
  compact: boolean;
}) {
  const copy = useStudioCopy();
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const visible = nodes.filter((node) => {
    const item = studioNodeContent(node, source);
    const facet =
      item.kind === 'world' || item.kind === 'background'
        ? 'location'
        : item.kind === 'object'
          ? 'prop'
          : item.kind;
    return (
      (filter === 'all' || facet === filter) &&
      `${item.title} ${item.text}`.toLowerCase().includes(query.toLowerCase())
    );
  });
  const sections = [
    {
      name: 'Text',
      icon: FileText,
      nodes: visible.filter((node) => node.type === 'text'),
    },
    {
      name: 'Images',
      icon: ImageIcon,
      nodes: visible.filter(
        (node) =>
          node.type === 'entity' ||
          (node.type === 'asset' && node.data.mediaKind === 'image')
      ),
    },
    {
      name: 'Video & audio',
      icon: Film,
      nodes: visible.filter(
        (node) => node.type === 'asset' && node.data.mediaKind !== 'image'
      ),
    },
  ];
  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-[#131313]">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4">
        <h2 className="text-sm font-medium">{copy('Project assets')}</h2>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={copy('Search')}
          aria-label={copy('Search project assets')}
          className="w-28 rounded-md bg-white/5 px-2 py-1 text-xs outline-none"
        />
      </header>
      <div className="flex shrink-0 gap-1 overflow-x-auto px-3 py-2">
        {[
          ['all', 'All'],
          ['character', 'Characters'],
          ['location', 'Locations'],
          ['prop', 'Props'],
        ].map(([id, label]) => (
          <button
            key={id}
            onClick={() => setFilter(id)}
            className={`rounded px-2 py-1 text-[11px] whitespace-nowrap ${filter === id ? 'bg-white/15 text-white' : 'text-white/50'}`}
          >
            {copy(label)}
          </button>
        ))}
      </div>
      <div
        className={
          compact
            ? 'flex min-h-0 flex-1 flex-col overflow-y-auto'
            : 'grid min-h-0 flex-1 grid-cols-[min(328px,45%)_minmax(0,1fr)] grid-rows-2 overflow-hidden'
        }
      >
        {sections.map((section, index) => (
          <section
            key={copy(section.name)}
            aria-label={copy(section.name)}
            className={`min-h-[140px] overflow-y-auto border-t border-white/10 p-4 ${!compact && index === 0 ? 'row-span-2 border-r' : ''}`}
          >
            <h3 className="mb-3 flex items-center gap-2 text-sm font-medium">
              <section.icon size={14} />
              {copy(section.name)}
              <span className="text-xs text-white/30">
                {section.nodes.length}
                {index !== 0 &&
                section.nodes.some(
                  (node) => !studioNodeContent(node, source).url
                )
                  ? ` · ${section.nodes.filter((node) => !studioNodeContent(node, source).url).length} without media`
                  : ''}
              </span>
            </h3>
            <div
              className={
                index === 0
                  ? 'space-y-2'
                  : 'grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2'
              }
            >
              {section.nodes.map((node) => {
                const item = studioNodeContent(node, source);
                return (
                  <button
                    key={node.id}
                    data-node-id={node.id}
                    onClick={() => onSelect(node.id)}
                    className={`overflow-hidden rounded-lg border bg-[#232323] text-left ${selectedId === node.id ? 'border-[#c9ff67]' : 'border-transparent hover:border-white/30'}`}
                  >
                    {index !== 0 ? (
                      item.thumbnail ? (
                        <img
                          src={item.thumbnail}
                          alt={item.title}
                          className="aspect-video w-full object-cover"
                        />
                      ) : (
                        <div className="flex aspect-video items-center justify-center text-white/30">
                          {item.kind === 'audio' ? <Music2 /> : <Film />}
                        </div>
                      )
                    ) : null}
                    <div className="p-2">
                      <div className="truncate text-xs">{item.title}</div>
                      {item.availability ? (
                        <p className="mt-1 text-[10px] text-white/45">
                          {item.availability}
                        </p>
                      ) : null}
                      {index === 0 ? (
                        <p className="mt-2 line-clamp-5 text-xs leading-5 whitespace-pre-wrap text-white/50">
                          {item.text || copy('Write a note or script')}
                        </p>
                      ) : null}
                    </div>
                  </button>
                );
              })}
              {section.nodes.length === 0 ? (
                <p className="py-5 text-xs text-white/35">
                  {copy("No ")}
                  {section.name.toLowerCase()} {copy(" yet")}
                </p>
              ) : null}
            </div>
            {index === 0 ? (
              <nav
                aria-label={copy('Shots')}
                className="mt-6 border-t border-white/10 pt-4"
              >
                <h3 className="mb-3 flex items-center gap-2 text-sm font-medium">
                  <Clapperboard size={14} />
                  {copy('Shots')}
                  <span className="text-xs text-white/30">
                    {visible.filter((node) => node.type === 'shot').length}
                  </span>
                </h3>
                <div className="space-y-2">
                  {visible
                    .filter((node) => node.type === 'shot')
                    .map((node) => {
                      const item = studioNodeContent(node, source);
                      return (
                        <button
                          key={node.id}
                          data-node-id={node.id}
                          onClick={() => onSelect(node.id)}
                          className={`block w-full rounded-lg border bg-[#232323] p-2 text-left ${selectedId === node.id ? 'border-[#c9ff67]' : 'border-transparent hover:border-white/30'}`}
                        >
                          <div className="truncate text-xs">{item.title}</div>
                          <div className="mt-1 text-[10px] text-white/45">
                            {item.availability}
                          </div>
                        </button>
                      );
                    })}
                  {!visible.some((node) => node.type === 'shot') ? (
                    <p className="py-2 text-xs text-white/35">
                      {copy('No shots yet')}
                    </p>
                  ) : null}
                </div>
              </nav>
            ) : null}
          </section>
        ))}
      </div>
    </div>
  );
}
