'use client';

import { useEffect, useRef, useState } from 'react';
import { Brush, Eraser, Loader2, Redo2, Undo2 } from 'lucide-react';

import { useDirectorStudioT } from '@/shared/blocks/director/director-studio-i18n';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import { CanvasSketch } from '@/shared/contracts/director-canvas';

export const EMPTY_SKETCH: CanvasSketch = {
  aspect: '1:1',
  description: '',
  strokes: [],
  references: [],
};
export function sketchPrompt(
  draft: CanvasSketch,
  entities: CreativeEntity[],
  instruction: string
) {
  const references = draft.references.map((reference, i) => {
    const entity = entities.find((e) => e.id === reference.entityId);
    return `${i + 2}: ${entity?.name ?? reference.entityId}`;
  });
  return [instruction, draft.description, ...references]
    .filter(Boolean)
    .join('\n\n');
}
const imageCache = new Map<string, Promise<HTMLImageElement>>();
function loadImage(url: string) {
  if (!imageCache.has(url))
    imageCache.set(
      url,
      new Promise((resolve, reject) => {
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.onload = () => resolve(image);
        image.onerror = () => {
          imageCache.delete(url);
          reject(new Error('image unavailable'));
        };
        image.src = url;
      })
    );
  return imageCache.get(url)!;
}
const button =
  'rounded-lg border border-white/10 px-3 py-1.5 text-xs hover:bg-white/10 disabled:opacity-30';
export function StudioSketchDialog({
  initial,
  entities,
  onChange,
  onClose,
  onPrepare,
}: {
  initial?: CanvasSketch;
  entities: CreativeEntity[];
  onChange: (draft: CanvasSketch) => void;
  onClose: () => void;
  onPrepare: (
    file: File,
    prompt: string,
    references: string[],
    aspect: string
  ) => Promise<void>;
}) {
  const t = useDirectorStudioT();
  const [draft, setDraft] = useState<CanvasSketch>(initial ?? EMPTY_SKETCH);
  const [past, setPast] = useState<CanvasSketch[]>([]),
    [future, setFuture] = useState<CanvasSketch[]>([]);
  const [erase, setErase] = useState(false),
    [color, setColor] = useState('#ef4444'),
    [width, setWidth] = useState(8);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const active = useRef<CanvasSketch['strokes'][number] | null>(null);
  const [live, setLive] = useState<CanvasSketch['strokes'][number] | null>(
    null
  );
  const available = entities.filter((e) => e.thumbUrl);
  const refs = draft.references
    .map((r) => available.find((e) => e.id === r.entityId))
    .filter((e): e is CreativeEntity => Boolean(e));
  const ratio =
    draft.aspect === '16:9' ? 16 / 9 : draft.aspect === '9:16' ? 9 / 16 : 1;
  const dimensions = {
    width: ratio < 1 ? Math.round(1024 * ratio) : 1024,
    height: ratio > 1 ? Math.round(1024 / ratio) : 1024,
  };
  const prompt = sketchPrompt(draft, entities, t('sketch.instruction'));
  const commit = (next: CanvasSketch) => {
    setPast((previous) => [...previous.slice(-39), draft]);
    setFuture([]);
    setDraft(next);
    onChange(next);
  };
  const undo = () => {
    const previous = past.at(-1);
    if (!previous) return;
    setPast(past.slice(0, -1));
    setFuture([draft, ...future]);
    setDraft(previous);
    onChange(previous);
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    setPast([...past, draft]);
    setFuture(future.slice(1));
    setDraft(next);
    onChange(next);
  };
  async function paint(
    target: HTMLCanvasElement,
    stroke?: CanvasSketch['strokes'][number] | null,
    valid = () => true
  ) {
    const images = await Promise.all(
      draft.references.map(async (reference) => {
        const entity = entities.find((e) => e.id === reference.entityId);
        if (!entity?.thumbUrl) throw new Error('reference missing');
        return { reference, image: await loadImage(entity.thumbUrl) };
      })
    );
    if (!valid()) return;
    target.width = dimensions.width;
    target.height = dimensions.height;
    const context = target.getContext('2d')!;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, target.width, target.height);
    for (const { reference, image } of images) {
      const w = reference.width * target.width,
        h = (w * image.height) / image.width;
      context.drawImage(
        image,
        reference.x * target.width,
        reference.y * target.height,
        w,
        h
      );
    }
    for (const line of [...draft.strokes, ...(stroke ? [stroke] : [])]) {
      context.lineWidth = line.width;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.strokeStyle = line.erase ? '#ffffff' : line.color;
      context.beginPath();
      line.points.forEach((p, i) =>
        i
          ? context.lineTo(p.x * target.width, p.y * target.height)
          : context.moveTo(p.x * target.width, p.y * target.height)
      );
      if (line.points.length === 1) {
        const p = line.points[0];
        context.lineTo(p.x * target.width + 0.01, p.y * target.height + 0.01);
      }
      context.stroke();
    }
  }
  useEffect(() => {
    let valid = true;
    if (canvas)
      void paint(canvas, live, () => valid).catch(() =>
        setError(t('sketch.referenceError'))
      );
    return () => {
      valid = false;
    };
  }, [canvas, draft, live, entities]);
  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - bounds.x) / bounds.width)),
      y: Math.max(0, Math.min(1, (event.clientY - bounds.y) / bounds.height)),
    };
  };
  const finish = () => {
    if (!active.current) return;
    commit({ ...draft, strokes: [...draft.strokes, active.current] });
    active.current = null;
    setLive(null);
  };
  const exportFile = async () => {
    const output = document.createElement('canvas');
    await paint(output);
    const blob = await new Promise<Blob>((resolve, reject) =>
      output.toBlob(
        (value) =>
          value ? resolve(value) : reject(new Error('export failed')),
        'image/png'
      )
    );
    return new File([blob], 'director-sketch.png', { type: 'image/png' });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="flex max-h-[90vh] w-[min(1100px,95vw)] max-w-none flex-col gap-0 overflow-hidden rounded-2xl border-white/10 bg-[#292929] p-0 text-white sm:max-w-none"
        onKeyDown={(e) => {
          if (
            (e.metaKey || e.ctrlKey) &&
            e.key.toLowerCase() === 'z' &&
            !(e.target as HTMLElement).matches('input,textarea')
          ) {
            e.preventDefault();
            e.shiftKey ? redo() : undo();
          }
        }}
      >
        <DialogTitle className="border-b border-white/10 px-5 py-3 text-sm">
          {t('sketch.title')}
        </DialogTitle>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#202020]">
            <div className="flex h-10 shrink-0 items-center gap-1 px-3">
              <button
                className={`${button} ${!erase ? 'border-[#ed28b8]' : ''}`}
                onClick={() => setErase(false)}
              >
                <Brush size={12} className="mr-1 inline" />
                {t('sketch.brush')}
              </button>
              <button
                className={`${button} ${erase ? 'border-[#ed28b8]' : ''}`}
                onClick={() => setErase(true)}
              >
                <Eraser size={12} className="mr-1 inline" />
                {t('sketch.eraser')}
              </button>
              <button
                className={button}
                aria-label={t('sketch.undo')}
                onClick={undo}
                disabled={!past.length}
              >
                <Undo2 size={13} />
              </button>
              <button
                className={button}
                aria-label={t('sketch.redo')}
                onClick={redo}
                disabled={!future.length}
              >
                <Redo2 size={13} />
              </button>
              <input
                className="ml-2 w-20"
                type="range"
                min="1"
                max="40"
                aria-label={t('sketch.size')}
                value={width}
                onChange={(e) => setWidth(Number(e.target.value))}
              />
              <span className="text-xs text-white/50">{width}</span>
              <input
                className="ml-auto size-7 bg-transparent"
                type="color"
                aria-label={t('sketch.color')}
                value={color}
                onChange={(e) => setColor(e.target.value)}
              />
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3">
              <canvas
                ref={setCanvas}
                data-testid="director-sketch-canvas"
                aria-label={t('sketch.canvas')}
                className="touch-none rounded bg-white"
                style={{
                  aspectRatio: ratio,
                  width: `min(100%, ${58 * ratio}vh)`,
                  height: 'auto',
                  maxWidth: '100%',
                }}
                onPointerDown={(e) => {
                  if (busy || draft.strokes.length >= 200) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  active.current = { color, width, erase, points: [point(e)] };
                  setLive(active.current);
                }}
                onPointerMove={(e) => {
                  if (!active.current || active.current.points.length >= 500)
                    return;
                  active.current = {
                    ...active.current,
                    points: [...active.current.points, point(e)],
                  };
                  setLive(active.current);
                }}
                onPointerUp={finish}
                onPointerCancel={finish}
              />
            </div>
          </div>
          <aside className="max-h-[62vh] w-full shrink-0 space-y-4 overflow-y-auto p-4 md:w-[280px]">
            <div>
              <p className="mb-2 text-xs text-white/50">{t('sketch.aspect')}</p>
              <div className="flex gap-1">
                {(['1:1', '16:9', '9:16'] as const).map((aspect) => (
                  <button
                    key={aspect}
                    aria-pressed={draft.aspect === aspect}
                    className={`${button} flex-1 ${draft.aspect === aspect ? 'border-[#ed28b8] bg-[#ed28b8]/15' : ''}`}
                    onClick={() => commit({ ...draft, aspect })}
                  >
                    {aspect}
                  </button>
                ))}
              </div>
            </div>
            {(['location', 'character'] as const).map((kind) => (
              <div key={kind}>
                <p className="mb-2 text-xs text-white/50">
                  {t(
                    kind === 'location' ? 'sketch.scenes' : 'sketch.characters'
                  )}
                </p>
                {available
                  .filter((entity) =>
                    kind === 'character'
                      ? entity.kind === 'character'
                      : ['location', 'world', 'background'].includes(
                          entity.kind
                        )
                  )
                  .map((entity) => {
                    const reference = draft.references.find(
                      (r) => r.entityId === entity.id
                    );
                    return (
                      <div
                        key={entity.id}
                        className="mb-1 rounded-lg border border-white/5 p-2"
                      >
                        <div className="flex items-center gap-2">
                          <img
                            src={entity.thumbUrl!}
                            alt=""
                            className="size-8 rounded object-cover"
                          />
                          <span className="min-w-0 flex-1 truncate text-xs">
                            {entity.name}
                          </span>
                          <button
                            className={button}
                            disabled={
                              !reference && draft.references.length >= 12
                            }
                            onClick={() =>
                              commit({
                                ...draft,
                                references: reference
                                  ? draft.references.filter(
                                      (r) => r.entityId !== entity.id
                                    )
                                  : [
                                      ...draft.references,
                                      {
                                        entityId: entity.id,
                                        x:
                                          0.1 +
                                          (draft.references.length % 3) * 0.25,
                                        y: 0.2,
                                        width: 0.25,
                                      },
                                    ],
                              })
                            }
                          >
                            {t(reference ? 'sketch.remove' : 'sketch.add')}
                          </button>
                        </div>
                        {reference && (
                          <div className="mt-2 grid gap-1">
                            {(['x', 'y', 'width'] as const).map((key) => (
                              <label
                                key={key}
                                className="flex items-center gap-2 text-[10px] text-white/50"
                              >
                                {t(`sketch.${key}`)}
                                <input
                                  type="range"
                                  min={key === 'width' ? 5 : 0}
                                  max={key === 'width' ? 100 : 90}
                                  aria-label={`${entity.name} ${t(`sketch.${key}`)}`}
                                  value={reference[key] * 100}
                                  onChange={(e) => {
                                    const next = {
                                      ...draft,
                                      references: draft.references.map((r) =>
                                        r === reference
                                          ? {
                                              ...r,
                                              [key]:
                                                Number(e.target.value) / 100,
                                            }
                                          : r
                                      ),
                                    };
                                    setDraft(next);
                                    onChange(next);
                                  }}
                                />
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            ))}
            <label className="block text-xs text-white/50">
              {t('sketch.description')}
              <textarea
                value={draft.description}
                maxLength={5000}
                onChange={(e) => {
                  const next = { ...draft, description: e.target.value };
                  setDraft(next);
                  onChange(next);
                }}
                className="mt-2 min-h-20 w-full rounded-lg border border-white/10 bg-white/5 p-2 text-white"
              />
            </label>
            <div>
              <p className="mb-2 text-xs text-white/50">
                {t('sketch.preview')}
              </p>
              <p className="max-h-32 overflow-y-auto rounded-lg bg-white/5 p-2 text-xs whitespace-pre-wrap text-white/60">
                {prompt}
              </p>
            </div>
          </aside>
        </div>
        {error && (
          <p role="alert" className="px-5 py-2 text-xs text-red-300">
            {error}
          </p>
        )}
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-white/10 p-4">
          <span className="mr-auto text-xs text-white/45">
            {t('sketch.draftHint')}
          </span>
          <button
            className={button}
            disabled={busy}
            onClick={() => commit({ ...draft, strokes: [], references: [] })}
          >
            {t('sketch.clear')}
          </button>
          <button
            className={button}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError('');
              void exportFile()
                .then((file) => {
                  const url = URL.createObjectURL(file);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = file.name;
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                })
                .catch(() => setError(t('sketch.referenceError')))
                .finally(() => setBusy(false));
            }}
          >
            {t('sketch.download')}
          </button>
          <button
            className="flex items-center gap-2 rounded-lg bg-[#ed28b8] px-4 py-2 text-sm disabled:opacity-40"
            disabled={
              busy || (!draft.strokes.length && !draft.references.length)
            }
            onClick={() => {
              setBusy(true);
              setError('');
              void exportFile()
                .then((file) =>
                  onPrepare(
                    file,
                    prompt,
                    refs.map((e) => e.thumbUrl!),
                    draft.aspect
                  )
                )
                .catch(() => setError(t('sketch.prepareError')))
                .finally(() => setBusy(false));
            }}
          >
            {busy && <Loader2 className="animate-spin" size={14} />}{' '}
            {t('sketch.generate')}
          </button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
