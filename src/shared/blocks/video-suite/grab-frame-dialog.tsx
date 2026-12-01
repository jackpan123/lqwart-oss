'use client';

/**
 * 抽帧器(`Grab frame`)—— 视频资产 `Use ⌄` 的第三项。
 *
 * 一条 7 格时间轴缩略、时间滑块配 `当前 / 总长` 与缓存进度、一行
 * `Keyboard shortcuts: ← → Fine-tune time`,底部左 `Image to Video` 次级钮、
 * 右 `Download frame` 粉色主钮。
 *
 * ## 为什么整件事在浏览器里做
 *
 * 抽一帧不需要后端:`<video>` seek 到 t、`drawImage` 进 canvas 就是那一帧。
 * 走后端反而要把整段视频再传一次、排一次队,而用户要的只是「这一帧」。
 * 代价是必须解决跨域 —— canvas 一旦被无 CORS 头的媒体污染,`toBlob` 会直接
 * 抛 SecurityError。所以源一律过 `corsSafeUrl()`:R2 那侧 origins=* 早就配好,
 * 但 CF 边缘不按 `Vary: Origin` 分键,展示用的那份副本很可能没带 ACAO ——
 * 加一个查询参数把 CORS 消费方顶到独立缓存键上,这是全站通用的老坑
 * (edit-image 的画布同款处理)。
 *
 * 时间轴缩略同样是本地抽的:7 个等距时间点各 seek 一次。seek 是异步的,
 * 必须串行(同一个 <video> 上并发 seek 只会得到最后一次的画面),所以进度
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';
import { stashHandoff } from '@/shared/blocks/image-suite/handoff';
import { useRouter } from '@/core/i18n/navigation';

const STRIP_COUNT = 7;

const NUDGE_SECONDS = 0.1;

export function GrabFrameDialog({
  url,
  onClose,
  onFrame,
  frameLabel,
}: {
  /** 源视频原件地址(不是缩略图)。 */
  url: string;
  onClose: () => void;
  /**
   * 帧上传后的自定义出口(Director 编辑器:把帧落成镜头图片版本)。
   * 给了就调它 + 关弹层,不再走 handoff 跳 /suite/animate-video。
   * 显式返回 false = 出口失败:弹层留在原地报错,不许静默关掉。
   */
  onFrame?: (uploadedUrl: string) => void | boolean | Promise<void | boolean>;
  /** onFrame 出口的按钮文案(缺省沿用 Image to Video)。 */
  frameLabel?: string;
}) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [strip, setStrip] = useState<string[]>([]);
  const [caching, setCaching] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const safeUrl = corsSafeUrl(url);

  /** seek 到 t 并等这一帧真的画出来(seeked 之后才有像素)。 */
  const seekTo = useCallback(async (video: HTMLVideoElement, t: number) => {
    if (Math.abs(video.currentTime - t) < 0.001) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        video.removeEventListener('seeked', done);
        resolve();
      };
      video.addEventListener('seeked', done);
      video.currentTime = t;
      // seek 卡住时不能把整个弹层锁死 —— 超时就当它到位了。
      setTimeout(done, 4000);
    });
  }, []);

  /** 把 video 当前画面画进 canvas,返回 dataURL(污染时抛)。 */
  const paint = useCallback((): string | null => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth) return null;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    try {
      return canvas.toDataURL('image/png');
    } catch {
      // 跨域污染:corsSafeUrl 没生效(或该桶真的没配 CORS)。
      setError('This video cannot be read for frame capture.');
      return null;
    }
  }, []);

  /* 元数据到手后抽时间轴那 7 格,抽完把播放头放回 0。 */
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;

    const onLoaded = async () => {
      if (cancelled) return;
      const total = Number.isFinite(video.duration) ? video.duration : 0;
      setDuration(total);
      if (total <= 0) return;
      const shots: string[] = [];
      for (let i = 0; i < STRIP_COUNT; i += 1) {
        if (cancelled) return;
        // 末格取 duration 会 seek 到片尾之后,取 99% 保险。
        await seekTo(video, (total * i) / STRIP_COUNT);
        const shot = paint();
        if (shot) shots.push(shot);
        setCaching(Math.round(((i + 1) / STRIP_COUNT) * 100));
      }
      if (cancelled) return;
      setStrip(shots);
      await seekTo(video, 0);
      setTime(0);
    };

    video.addEventListener('loadedmetadata', onLoaded);
    return () => {
      cancelled = true;
      video.removeEventListener('loadedmetadata', onLoaded);
    };
  }, [paint, seekTo]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      setTime((current) => {
        const next =
          event.key === 'ArrowLeft'
            ? Math.max(0, current - NUDGE_SECONDS)
            : Math.min(duration, current + NUDGE_SECONDS);
        const video = videoRef.current;
        if (video) void seekTo(video, next);
        return next;
      });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [duration, onClose, seekTo]);

  const download = () => {
    const data = paint();
    if (!data) return;
    const a = document.createElement('a');
    a.href = data;
    a.download = `frame-${time.toFixed(2)}s.png`;
    a.click();
  };

  /**
   * 这一帧 → Frame to Video 的起始帧。
   *
   * 先直传落桶再走 handoff:槽位里装的必须是一个**后端拉得到**的 URL,
   * dataURL 在提交时喂给供应商是拿不到东西的。
   */
  const toVideo = async () => {
    const data = paint();
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await (await fetch(data)).blob();
      const form = new FormData();
      /*
       * 上传口契约:字段名是 **files(复数)**、响应读 **data.urls[0]**
       * (upload-image/route.ts 实定;workbench.tsx:2827 有同坑注释)。
       * 此前这里写成 file/data.url,这颗钮线上恒 400「No files provided」
       * —— P3 接线时顺手修正(2026-08-25)。
       */
      form.append(
        'files',
        new File([blob], 'frame.png', { type: 'image/png' })
      );
      const res = await fetch('/api/storage/upload-image', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json()) as {
        data?: { urls?: string[] };
        message?: string;
      };
      const uploaded = payload.data?.urls?.[0];
      if (!uploaded) {
        setError(payload.message ?? 'Upload failed.');
        return;
      }
      if (onFrame) {
        const outcome = await onFrame(uploaded);
        if (outcome === false) {
          setError('Could not add the frame. Try again.');
          return;
        }
        onClose();
        return;
      }
      stashHandoff({ tool: 'animate-video', source: uploaded });
      onClose();
      router.push('/suite/animate-video');
    } catch {
      setError('Upload failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <div
        role="dialog"
        aria-label="Grab frame"
        className="relative flex w-full max-w-[730px] flex-col rounded-[16px] border border-[#d6e1ff]/[0.04] bg-[#161718] shadow-[0_24px_64px_rgba(0,0,0,0.6)]"
      >
        <div className="flex items-center px-5 py-4">
          <h2 className="text-[15px] font-semibold text-white">Grab frame</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close grab frame"
            className="ml-auto flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#9ba1a6] transition-colors hover:bg-white/5"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex justify-center px-5">
          {/*
            预览就是那个 <video> 本身(seek 到哪儿显示哪儿),不另画一层
            canvas —— 两处画面靠同一个播放头保证一致,canvas 只在按下
            Download / Image to Video 的那一刻取像素。
          */}
          <video
            ref={videoRef}
            src={safeUrl}
            crossOrigin="anonymous"
            muted
            playsInline
            preload="auto"
            className="max-h-[320px] w-auto rounded-[8px] bg-black"
          />
          <canvas ref={canvasRef} className="hidden" />
        </div>

        <div className="mt-4 flex gap-[2px] overflow-hidden px-5">
          {strip.map((shot, index) => (
            <button
              key={index}
              type="button"
              aria-label={`Jump to ${((duration * index) / STRIP_COUNT).toFixed(1)}s`}
              onClick={() => {
                const t = (duration * index) / STRIP_COUNT;
                setTime(t);
                const video = videoRef.current;
                if (video) void seekTo(video, t);
              }}
              className="min-w-0 flex-1 cursor-pointer"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- dataURL 帧,不过 next/image */}
              <img src={shot} alt="" className="h-[56px] w-full object-cover" />
            </button>
          ))}
        </div>

        <div className="flex items-center gap-4 px-5 py-4">
          <span className="w-[72px] shrink-0 font-mono text-[12px] text-[#9ba1a6]">
            {time.toFixed(1)} / {duration.toFixed(1)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(duration, 0.1)}
            step={0.01}
            value={time}
            aria-label="Frame time"
            onChange={(event) => {
              const next = Number(event.target.value);
              setTime(next);
              const video = videoRef.current;
              if (video) void seekTo(video, next);
            }}
            className="h-1 min-w-0 flex-1 cursor-pointer accent-[#fb23c2]"
          />
          <span className="w-[92px] shrink-0 text-right text-[12px] text-[#696e77]">
            {caching < 100 ? `Caching ${caching}%` : ''}
          </span>
        </div>

        <div className="flex items-center gap-3 px-5 pb-5">
          <span className="text-[12px] text-[#696e77]">
            Keyboard shortcuts: ← → Fine-tune time
          </span>
          {error && (
            <span className="text-[12px] text-[#ff6b81]">{error}</span>
          )}
          <button
            type="button"
            onClick={() => void toVideo()}
            disabled={busy}
            className="ml-auto flex h-9 cursor-pointer items-center gap-2 rounded-[10px] bg-[#ddeaf8]/[0.08] px-3 text-[13px] font-medium text-[#edeef0] transition-colors hover:bg-[#ddeaf8]/[0.12] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'Uploading…' : (frameLabel ?? 'Image to Video')}
          </button>
          <button
            type="button"
            onClick={download}
            className="flex h-9 cursor-pointer items-center gap-2 rounded-[10px] bg-[#fb23c2] px-3 text-[13px] font-bold text-white transition hover:brightness-105"
          >
            Download frame
          </button>
        </div>
      </div>
    </div>
  );
}
