'use client';

import { useEffect, useRef, useState } from 'react';

import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';
import { AssetUploadResult } from '@/shared/contracts/asset-uploads';
import type { ProductionRework } from '@/shared/contracts/director-production-run';

/** An explicit authoring action. Upload completes before the immutable rework
 * request is submitted; all subsequent production continues on the server. */
export function StudioFrameCrop({
  source,
  disabled,
  onPrepared,
}: {
  source: { versionId: string; url: string };
  disabled: boolean;
  onPrepared: (crop: ProductionRework['frameCrop'] | null) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useRef<HTMLImageElement | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [loaded, setLoaded] = useState(false);
  const [scale, setScale] = useState(0.75);
  const [x, setX] = useState(0.125);
  const [y, setY] = useState(0.05);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const img = image.current,
      view = canvas.current;
    if (!loaded || !img || !view) return;
    view.width = Math.round(img.naturalWidth * scale);
    view.height = Math.round(img.naturalHeight * scale);
    view
      .getContext('2d')
      ?.drawImage(
        img,
        Math.min(
          Math.round(x * img.naturalWidth),
          img.naturalWidth - view.width
        ),
        Math.min(
          Math.round(y * img.naturalHeight),
          img.naturalHeight - view.height
        ),
        view.width,
        view.height,
        0,
        0,
        view.width,
        view.height
      );
  }, [loaded, scale, x, y]);
  const edit = (key: 'x' | 'y' | 'scale', value: number) => {
    onPrepared(null);
    setSaved(false);
    setError('');
    if (key === 'scale') {
      const v = Math.max(0.2, Math.min(1, value));
      setScale(v);
      setX((p) => Math.min(p, 1 - v));
      setY((p) => Math.min(p, 1 - v));
    } else if (key === 'x') setX(Math.max(0, Math.min(1 - scale, value)));
    else setY(Math.max(0, Math.min(1 - scale, value)));
  };
  const upload = async () => {
    if (!canvas.current || !image.current) return;
    setBusy(true);
    setError('');
    try {
      if (Math.min(canvas.current.width, canvas.current.height) < 256)
        throw new Error('Keep at least 256 pixels on the shorter side.');
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.current!.toBlob(
          (b) =>
            b ? resolve(b) : reject(new Error('Unable to prepare crop.')),
          'image/png'
        )
      );
      const data = new FormData();
      data.append(
        'files',
        new File([blob], 'director-frame-crop.png', { type: 'image/png' })
      );
      const response = await fetch('/api/assets/upload', {
        method: 'POST',
        body: data,
      });
      const body = await response.json();
      if (!body.success)
        throw new Error(body.error?.message || 'Unable to save crop.');
      const result = AssetUploadResult.parse(body.data);
      const asset = result.items[0];
      if (!asset) throw new Error('The cropped image was not accepted.');
      if (!alive.current) return;
      onPrepared({
        sourceVersionId: source.versionId,
        assetId: asset.id,
        x,
        y,
        scale,
      });
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save crop.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <p>
        Crop the saved image while keeping its aspect ratio. The original stays
        in history. The replacement must pass both frame reviews before video
        generation.
      </p>
      <img
        src={corsSafeUrl(source.url)}
        crossOrigin="anonymous"
        alt="Original saved frame"
        className="mx-auto max-h-20 rounded"
        onLoad={(event) => {
          image.current = event.currentTarget;
          setLoaded(true);
        }}
        onError={() =>
          setError('Unable to load this saved image for cropping.')
        }
      />
      {!loaded && !error ? <p>Loading saved image…</p> : null}
      <canvas
        ref={canvas}
        aria-label="Cropped frame preview"
        className="mx-auto max-h-96 max-w-full rounded-lg"
      />
      <div className="grid grid-cols-3 gap-2">
        {(['scale', 'x', 'y'] as const).map((key) => (
          <label key={key}>
            {key === 'scale' ? 'Size %' : key === 'x' ? 'Left %' : 'Top %'}
            <input
              type="number"
              aria-label={
                key === 'scale'
                  ? 'Crop size percent'
                  : key === 'x'
                    ? 'Crop left percent'
                    : 'Crop top percent'
              }
              min={key === 'scale' ? 20 : 0}
              max={key === 'scale' ? 100 : (1 - scale) * 100}
              step="1"
              value={Math.round({ scale, x, y }[key] * 10000) / 100}
              disabled={disabled || busy}
              onChange={(e) => edit(key, Number(e.target.value) / 100)}
              className="mt-1 w-full rounded border border-white/20 bg-[#17181c] p-2"
            />
          </label>
        ))}
      </div>
      <button
        type="button"
        disabled={disabled || busy || !loaded || saved}
        onClick={() => void upload()}
        className="rounded-full border border-white/20 px-3 py-2"
      >
        {busy ? 'Saving crop…' : saved ? 'Crop saved' : 'Save cropped frame'}
      </button>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
