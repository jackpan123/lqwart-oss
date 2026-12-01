'use client';

/**
 * 录音 / 录像弹框(Lip-Sync 的 `Record Audio`、Motion Sync 的 `Record video`)。
 *
 * 2026-08-31 之前这两个入口点开的是**系统文件选择器** —— 名不副实的两颗
 * `Record Voiceover` / `Record Video` 组件),这里按同一形态用 MediaRecorder
 * (权限三态、副题模板、WebM 拒收原话)。
 *
 * ## 录音为什么转 WAV
 *
 * MediaRecorder 的音频容器随浏览器走(Chrome webm/opus、Safari mp4/aac),
 * 而下游 fal 的 lipsync 端点吃的是常规音频(0048 实证 mp3/wav 一类);录完
 * 用 AudioContext 解码再重采样成 **32kHz 单声道 WAV** —— 语音内容够用,
 * 60s 约 3.8MB,压得进 kling-lipsync「音频 ≤5MB」的闸,格式问题在源头消掉。
 *
 * ## 录像为什么拒收 WebM
 *
 * fal 的 motion 端点吃 mp4/mov。优先请求 `video/mp4`(新 Chrome / Safari
 * supported / Please use Chrome or Safari to record in MP4, or upload an
 * MP4/MOV file instead.」—— 不把一个必被端点拒的文件塞进槽里。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Pause, Play, Square, Trash2, X } from 'lucide-react';

import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  MEDIA_UPLOAD_MAX_BYTES,
  MEDIA_UPLOAD_MAX_MB,
} from '@/shared/lib/upload-limits';

type PermissionState = 'blocked' | 'requesting' | 'granted';

const formatTime = (seconds: number): string => {
  const whole = Math.max(0, Math.floor(seconds));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
};

/** 100MB —— 就是 /api/storage/upload-media 的体积闸(共用常量,LQW-124)。 */
const MAX_RECORDING_BYTES = MEDIA_UPLOAD_MAX_BYTES;

/* ------------------------------------------------------------------ *
 * WAV 编码(录音那侧)
 * ------------------------------------------------------------------ */

/** AudioBuffer → 16-bit PCM 单声道 WAV(32kHz 由重采样保证)。 */
function encodeWav(buffer: AudioBuffer): Blob {
  const channel = buffer.getChannelData(0);
  const sampleRate = buffer.sampleRate;
  const bytesPerSample = 2;
  const dataSize = channel.length * bytesPerSample;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);
  const writeString = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1)
      view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < channel.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, channel[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return new Blob([out], { type: 'audio/wav' });
}

/** 任意音频 Blob → 32kHz 单声道 WAV File(解不出来返回 null)。 */
async function blobToWavFile(blob: Blob): Promise<File | null> {
  try {
    const raw = await blob.arrayBuffer();
    const probe = new AudioContext();
    const decoded = await probe.decodeAudioData(raw.slice(0));
    void probe.close();
    const rate = 32000;
    const offline = new OfflineAudioContext(
      1,
      Math.max(1, Math.ceil(decoded.duration * rate)),
      rate
    );
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    return new File([encodeWav(rendered)], 'voiceover.wav', {
      type: 'audio/wav',
    });
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * 共用壳
 * ------------------------------------------------------------------ */

function DialogShell({
  title,
  subtitle,
  onClose,
  children,
  maxWidth = 494,
}: {
  title: string;
  subtitle: string;
  onClose: () => void;
  children: React.ReactNode;
  /**
   * 面板宽上限。缺省 494;
   * 拼出来的 Tailwind 任意值类名扫不到。
   */
  maxWidth?: number;
}) {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4">
      <div
        style={{ maxWidth }}
        className="relative flex w-full flex-col rounded-[20px] border border-[#d6e1ff]/[0.04] bg-[#16181a] p-2"
      >
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute top-2 right-2 flex size-8 cursor-pointer items-center justify-center rounded-full bg-[#ddeaf8]/[0.08] text-[#b0b4ba] transition-colors hover:text-white"
        >
          <X size={16} />
        </button>
        <div className="flex flex-col items-center gap-6 px-4 pt-3 pb-2">
          <div className="flex w-full flex-col items-center gap-0 px-2 py-3">
            <p className="text-center text-[16px] leading-6 font-semibold text-[#edeef0]">
              {title}
            </p>
            <p className="text-[12px] leading-4 font-medium text-[#b0b4ba]">
              {subtitle}
            </p>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

function PermissionPane({
  state,
  heading,
  hint,
  onRequest,
  minHeight,
}: {
  state: Exclude<PermissionState, 'granted'>;
  heading: string;
  hint: string;
  onRequest: () => void;
  minHeight: number;
}) {
  return (
    <div
      style={{ minHeight }}
      className="flex w-full flex-col items-center justify-center gap-3 rounded-[12px] bg-[#101112] px-4"
    >
      {state === 'blocked' ? (
        <>
          <p className="text-center text-[14px] font-medium text-[#edeef0]">
            {heading}
          </p>
          <p className="text-center text-[12px] text-[#b0b4ba]">{hint}</p>
          <button
            type="button"
            onClick={onRequest}
            className="cursor-pointer rounded-[10px] bg-[#fb23c2] px-3 py-1.5 text-[13px] leading-5 font-semibold text-white transition hover:brightness-105"
          >
            Request Permission
          </button>
        </>
      ) : (
        <p className="text-[12px] text-[#b0b4ba]">
          {heading === 'Microphone Permission Required'
            ? 'Requesting microphone access...'
            : 'Requesting camera access...'}
        </p>
      )}
    </div>
  );
}

function ConfirmButton({
  disabled,
  busy,
  onClick,
}: {
  disabled: boolean;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <div className="flex items-center justify-center p-3">
      <button
        type="button"
        disabled={disabled || busy}
        onClick={onClick}
        className="w-[164px] cursor-pointer rounded-[12px] bg-white px-3 py-2 text-[14px] leading-5 font-semibold text-black transition hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {busy ? 'Uploading...' : 'Confirm'}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Record Voiceover(Lip-Sync)
 * ------------------------------------------------------------------ */

const WAVE_BARS = 75;

export function RecordVoiceoverDialog({
  min,
  max,
  busy,
  onClose,
  onConfirm,
}: {
  /** 当前模型的音频时长区间(秒)—— 副题 `${min}s–${max}s available`。 */
  min: number;
  max: number;
  /** 上传中(Confirm 换 Uploading...)。 */
  busy: boolean;
  onClose: () => void;
  /** 录音已转成 WAV 文件;上传与落槽由调用方做。 */
  onConfirm: (file: File) => void;
}) {
  const [perm, setPerm] = useState<PermissionState>('blocked');
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [bars, setBars] = useState<number[]>(() => Array(WAVE_BARS).fill(4));
  const [taken, setTaken] = useState<{ file: File; url: string; seconds: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const barsRef = useRef<number[]>(Array(WAVE_BARS).fill(4));

  /** 停流 + 停波形采样(卸载与确认共用)。 */
  const teardown = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
  }, []);
  useEffect(
    () => () => {
      teardown();
      if (taken) URL.revokeObjectURL(taken.url);
    },
    // 只在卸载时清 —— taken 的 URL 在 delete/confirm 处各自回收。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const requestMic = async () => {
    setPerm('requesting');
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      setPerm('granted');
    } catch {
      setPerm('blocked');
      setError('Enable microphone access to record audio');
    }
  };

  const beginRecording = () => {
    const stream = streamRef.current;
    if (!stream) return;
    setError(null);
    chunksRef.current = [];
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream);
    } catch {
      setError('Recording is not supported in this browser.');
      return;
    }
    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = async () => {
      const blob = new Blob(chunksRef.current, {
        type: recorder.mimeType || 'audio/webm',
      });
      const file = await blobToWavFile(blob);
      if (!file) {
        setError('Could not process the recording. Try again.');
        return;
      }
      const seconds = (Date.now() - startedAtRef.current) / 1000;
      setTaken({ file, url: URL.createObjectURL(file), seconds });
    };
    // 波形:AnalyserNode 实时采样,推进 75 根柱的滚动窗口。
    const ctx = new AudioContext();
    audioCtxRef.current = ctx;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const sample = () => {
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (const v of data) peak = Math.max(peak, Math.abs(v - 128) / 128);
      const next = [...barsRef.current.slice(1), 4 + peak * 17];
      barsRef.current = next;
      setBars(next);
      setElapsed((Date.now() - startedAtRef.current) / 1000);
      rafRef.current = requestAnimationFrame(sample);
    };
    startedAtRef.current = Date.now();
    setElapsed(0);
    setRecording(true);
    recorder.start();
    rafRef.current = requestAnimationFrame(sample);
  };

  const stopRecording = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    setRecording(false);
    recorderRef.current?.stop();
    void audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
  }, []);

  useEffect(() => {
    if (recording && elapsed >= max) stopRecording();
  }, [recording, elapsed, max, stopRecording]);

  const discardTake = () => {
    if (taken) URL.revokeObjectURL(taken.url);
    setTaken(null);
    setPlaying(false);
    setElapsed(0);
    const flat = Array(WAVE_BARS).fill(4);
    barsRef.current = flat;
    setBars(flat);
  };

  const togglePlayback = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      void audio.play();
      setPlaying(true);
    }
  };

  const tooShort = taken !== null && taken.seconds < min;
  const canConfirm = taken !== null && !tooShort;

  return (
    <DialogShell
      title="Record Voiceover"
      subtitle={`${min}s–${max}s available`}
      onClose={() => {
        teardown();
        onClose();
      }}
    >
      {perm !== 'granted' ? (
        <PermissionPane
          state={perm}
          heading="Microphone Permission Required"
          hint="Enable microphone access to record audio"
          onRequest={() => void requestMic()}
          minHeight={168}
        />
      ) : (
        <div className="flex min-h-[168px] w-full flex-col items-center justify-center gap-2 rounded-[12px] bg-[#101112] px-4 py-3">
          <p className="text-[16px] leading-6 font-medium text-[#b0b4ba]">
            {taken
              ? `${formatTime(0)} / ${formatTime(taken.seconds)}`
              : formatTime(elapsed)}
          </p>
          {/* 波形(75 柱,录制中滚动;录完静态)。 */}
          <div className="flex h-[52px] w-full items-center justify-center gap-[2px] overflow-hidden px-2 py-1">
            {bars.map((height, index) => (
              <span
                key={index}
                style={{ height: Math.min(21, height) }}
                className={`w-[2px] shrink-0 rounded-full ${
                  taken || recording ? 'bg-[#fb23c2]' : 'bg-[#43484e]'
                }`}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            {!taken ? (
              <button
                type="button"
                aria-label={recording ? 'Stop recording' : 'Start recording'}
                onClick={recording ? stopRecording : beginRecording}
                className="flex size-10 cursor-pointer items-center justify-center rounded-full bg-[#e5484d] text-white transition hover:brightness-110"
              >
                {recording ? <Square size={14} fill="currentColor" /> : <Mic size={16} />}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  aria-label={playing ? 'Pause playback' : 'Play recording'}
                  onClick={togglePlayback}
                  className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-white/90 text-black transition hover:bg-white"
                >
                  {playing ? (
                    <Pause size={14} fill="currentColor" />
                  ) : (
                    <Play size={14} fill="currentColor" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label="Delete recording"
                  onClick={discardTake}
                  className="flex size-8 cursor-pointer items-center justify-center rounded-[10px] bg-[#e5484d]/20 text-[#ff6369] transition hover:bg-[#e5484d]/30"
                >
                  <Trash2 size={14} />
                </button>
                <audio
                  ref={audioRef}
                  src={taken.url}
                  onEnded={() => setPlaying(false)}
                />
              </>
            )}
          </div>
        </div>
      )}
      {(error || tooShort) && (
        <p className="text-center text-[12px] leading-4 text-[#ff6369]">
          {error ?? `Record at least ${min}s of audio.`}
        </p>
      )}
      <ConfirmButton
        disabled={!canConfirm}
        busy={busy}
        onClick={() => {
          if (!taken) return;
          teardown();
          onConfirm(taken.file);
        }}
      />
    </DialogShell>
  );
}

/* ------------------------------------------------------------------ *
 * Trim Audio(Lip-Sync:音频超模型上限时标题行浮出的红字入口)
 *
 * 重传后落回槽位。这里同样在浏览器里做:fetch(corsSafeUrl)→ decode →
 * OfflineAudioContext 裁段重采样 → WAV 直传 —— 裁一段不需要后端。
 * corsSafeUrl 是全站老坑(CF 边缘不按 Vary:Origin 分键),fetch 读字节
 * 必须走独立缓存键。
 * ------------------------------------------------------------------ */

export function AudioTrimDialog({
  url,
  min,
  max,
  busy,
  onClose,
  onConfirm,
}: {
  /** 槽里那段超限音频的 URL。 */
  url: string;
  /** 模型的合法时长区间(秒)—— 裁出的选区必须落在里面。 */
  min: number;
  max: number;
  busy: boolean;
  onClose: () => void;
  onConfirm: (file: File) => void;
}) {
  const [decoded, setDecoded] = useState<AudioBuffer | null>(null);
  const [failed, setFailed] = useState(false);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(max);
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(corsSafeUrl(url));
        if (!res.ok) throw new Error(String(res.status));
        const raw = await res.arrayBuffer();
        const ctx = new AudioContext();
        const buffer = await ctx.decodeAudioData(raw);
        void ctx.close();
        if (!alive) return;
        setDecoded(buffer);
        setStart(0);
        setEnd(Math.min(buffer.duration, max));
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [url, max]);

  const total = decoded?.duration ?? 0;
  const span = end - start;
  const valid = decoded !== null && span >= min && span <= max + 0.001;

  /** 试听选区:seek 到 start,过了 end 就停(timeupdate 驱动)。 */
  const togglePreview = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
      return;
    }
    audio.currentTime = start;
    void audio.play();
    setPlaying(true);
  };

  const confirmTrim = async () => {
    if (!decoded || !valid) return;
    const rate = 32000;
    const frames = Math.max(1, Math.ceil(span * rate));
    const offline = new OfflineAudioContext(1, frames, rate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    // start(when, offset, duration):从原始音轨的 start 秒起放 span 秒。
    source.start(0, start, span);
    const rendered = await offline.startRendering();
    onConfirm(
      new File([encodeWav(rendered)], 'trimmed-audio.wav', {
        type: 'audio/wav',
      })
    );
  };

  const fmt = (value: number) => `${value.toFixed(1)}s`;

  return (
    <DialogShell
      title="Trim Audio"
      subtitle={`Select ${min}s–${max}s`}
      onClose={onClose}
    >
      {failed ? (
        <p className="text-center text-[12px] leading-4 text-[#ff6369]">
          Could not load this audio. Try re-uploading it.
        </p>
      ) : !decoded ? (
        <div className="flex h-[120px] w-full items-center justify-center rounded-[12px] bg-[#101112]">
          <p className="text-[12px] text-[#b0b4ba]">Loading audio…</p>
        </div>
      ) : (
        <div className="flex w-full flex-col gap-3 rounded-[12px] bg-[#101112] px-4 py-4">
          {/* 选区示意条:全长灰底,选中段品牌粉。 */}
          <div className="relative h-3 w-full overflow-hidden rounded-full bg-[#2c3035]">
            <div
              className="absolute inset-y-0 rounded-full bg-[#fb23c2]"
              style={{
                left: `${(start / total) * 100}%`,
                width: `${(span / total) * 100}%`,
              }}
            />
          </div>
          <label className="flex items-center gap-3 text-[12px] leading-4 text-[#b0b4ba]">
            <span className="w-10 shrink-0">Start</span>
            <input
              type="range"
              min={0}
              max={total}
              step={0.1}
              value={start}
              onChange={(event) => {
                const next = Math.min(Number(event.target.value), end - min);
                setStart(Math.max(0, next));
              }}
              className="w-full accent-[#fb23c2]"
            />
            <span className="w-12 shrink-0 text-right text-[#edeef0]">
              {fmt(start)}
            </span>
          </label>
          <label className="flex items-center gap-3 text-[12px] leading-4 text-[#b0b4ba]">
            <span className="w-10 shrink-0">End</span>
            <input
              type="range"
              min={0}
              max={total}
              step={0.1}
              value={end}
              onChange={(event) => {
                const raw = Number(event.target.value);
                // 选区夹进 [min,max]:太短拉回 min、太长截到 max。
                const next = Math.min(
                  Math.max(raw, start + min),
                  start + max,
                  total
                );
                setEnd(next);
              }}
              className="w-full accent-[#fb23c2]"
            />
            <span className="w-12 shrink-0 text-right text-[#edeef0]">
              {fmt(end)}
            </span>
          </label>
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={togglePreview}
              className="flex cursor-pointer items-center gap-1.5 rounded-[10px] bg-[#ddeaf8]/[0.08] px-2.5 py-1.5 text-[12px] leading-4 font-medium text-[#edeef0] transition hover:bg-[#ddeaf8]/[0.14]"
            >
              {playing ? (
                <Pause size={12} fill="currentColor" />
              ) : (
                <Play size={12} fill="currentColor" />
              )}
              Preview
            </button>
            <p className="text-[12px] leading-4 text-[#b0b4ba]">
              Selected: <span className="text-[#edeef0]">{fmt(span)}</span> /{' '}
              {fmt(total)}
            </p>
          </div>
          <audio
            ref={audioRef}
            src={corsSafeUrl(url)}
            onTimeUpdate={(event) => {
              const audio = event.currentTarget;
              if (playing && audio.currentTime >= end) {
                audio.pause();
                setPlaying(false);
              }
            }}
            onEnded={() => setPlaying(false)}
          />
        </div>
      )}
      <ConfirmButton
        disabled={!valid}
        busy={busy}
        onClick={() => void confirmTrim()}
      />
    </DialogShell>
  );
}

/* ------------------------------------------------------------------ *
 * Record Video(Motion Sync)
 * ------------------------------------------------------------------ */

export function VideoRecordDialog({
  min,
  max,
  busy,
  onClose,
  onConfirm,
  uploadError = null,
  onClearUploadError,
}: {
  /** 参考视频时长下限(秒)—— 副题 `Minimum ${min}s required`。 */
  min: number;
  /** 上限(秒),到点自动停。 */
  max: number;
  busy: boolean;
  onClose: () => void;
  onConfirm: (file: File) => void;
  /**
   * 确认后直传失败时后端给的报错(LQW-63)。弹框不关,画在已有红字区 ——
   * 否则它只落在弹框背后那个槽的灰字行里,被遮罩盖住等于静默。
   */
  uploadError?: string | null;
  /** 重新开录 / 删掉这一条时清掉 uploadError。 */
  onClearUploadError?: () => void;
}) {
  const [perm, setPerm] = useState<PermissionState>('blocked');
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [taken, setTaken] = useState<{ file: File; url: string; seconds: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);
  // 只显示本次 Confirm 之后的上传报错,槽上开框前留下的旧错不带进来。
  const [submitted, setSubmitted] = useState(false);
  const shownUploadError = submitted ? uploadError : null;

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const teardown = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);
  useEffect(
    () => () => {
      teardown();
      if (taken) URL.revokeObjectURL(taken.url);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const requestCamera = async () => {
    setPerm('requesting');
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      });
      streamRef.current = stream;
      setPerm('granted');
    } catch {
      setPerm('blocked');
    }
  };

  // 授权后把流接到预览 <video>(ref 在权限盒渲染时还不存在,effect 里接)。
  useEffect(() => {
    if (perm === 'granted' && !taken && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [perm, taken]);

  const beginRecording = () => {
    const stream = streamRef.current;
    if (!stream) return;
    setError(null);
    setSubmitted(false);
    onClearUploadError?.();
    chunksRef.current = [];
    /*
     * 优先 mp4(新 Chrome / Safari 都支持);拿不到才落浏览器缺省。缺省若是
     */
    const wantMp4 =
      typeof MediaRecorder.isTypeSupported === 'function' &&
      MediaRecorder.isTypeSupported('video/mp4');
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(
        stream,
        wantMp4 ? { mimeType: 'video/mp4' } : undefined
      );
    } catch {
      setError({ title: 'Recording is not supported in this browser.' });
      return;
    }
    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const mime = recorder.mimeType || chunksRef.current[0]?.type || '';
      /*
       * Chrome 录 mp4 回报的是 `video/mp4;codecs=avc1,opus`,upload-media 的
       * 白名单按裸类型精确比对,带参数就被拒(LQW-63)。File 只带分号前的
       */
      const baseMime = mime.split(';')[0].trim().toLowerCase() || 'video/mp4';
      const blob = new Blob(chunksRef.current, { type: baseMime });
      if (mime.includes('webm')) {
        setError({
          title: 'WebM format is not supported',
          hint: 'Please use Chrome or Safari to record in MP4, or upload an MP4/MOV file instead.',
        });
        return;
      }
      if (blob.size > MAX_RECORDING_BYTES) {
        setError({
          title: 'Video file too large',
          hint: `Maximum file size is ${MEDIA_UPLOAD_MAX_MB}MB.`,
        });
        return;
      }
      const seconds = (Date.now() - startedAtRef.current) / 1000;
      const ext = baseMime === 'video/quicktime' ? 'mov' : 'mp4';
      const file = new File([blob], `motion-reference.${ext}`, {
        type: baseMime,
      });
      setTaken({ file, url: URL.createObjectURL(file), seconds });
    };
    startedAtRef.current = Date.now();
    setElapsed(0);
    setRecording(true);
    recorder.start();
    timerRef.current = setInterval(
      () => setElapsed((Date.now() - startedAtRef.current) / 1000),
      200
    );
  };

  const stopRecording = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    setRecording(false);
    recorderRef.current?.stop();
  }, []);

  useEffect(() => {
    if (recording && elapsed >= max) stopRecording();
  }, [recording, elapsed, max, stopRecording]);

  const discardTake = () => {
    if (taken) URL.revokeObjectURL(taken.url);
    setTaken(null);
    setPlaying(false);
    setElapsed(0);
    setSubmitted(false);
    onClearUploadError?.();
    // 回到取景态:流还开着,effect 会把它重新接回预览。
  };

  const canConfirm = taken !== null && taken.seconds >= min;

  return (
    <DialogShell
      title="Record Video"
      subtitle={`Minimum ${min}s required`}
      maxWidth={720}
      onClose={() => {
        teardown();
        onClose();
      }}
    >
      {perm !== 'granted' ? (
        <PermissionPane
          state={perm}
          heading="Camera Permission Required"
          hint="Enable camera access to record video"
          onRequest={() => void requestCamera()}
          minHeight={220}
        />
      ) : (
        <div className="flex w-full flex-col items-center gap-3 rounded-[12px] px-1 py-1">
          <div className="relative aspect-video w-full overflow-hidden rounded-[10px] bg-black">
            {taken ? (
              <video
                key="playback"
                src={taken.url}
                playsInline
                onEnded={() => setPlaying(false)}
                ref={videoRef}
                className="h-full w-full object-cover"
              />
            ) : (
              <video
                key="live"
                ref={videoRef}
                autoPlay
                muted
                playsInline
                className="h-full w-full object-cover"
              />
            )}
            {recording && (
              <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/60 px-3 py-1.5">
                <span className="size-2 animate-pulse rounded-full bg-[#e5484d]" />
                <span className="text-[12px] leading-4 font-medium text-white">
                  {formatTime(elapsed)}
                </span>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!taken ? (
              <button
                type="button"
                aria-label={recording ? 'Stop recording' : 'Start recording'}
                onClick={recording ? stopRecording : beginRecording}
                className="flex size-10 cursor-pointer items-center justify-center rounded-full bg-[#e5484d] text-white transition hover:brightness-110"
              >
                {recording ? (
                  <Square size={14} fill="currentColor" />
                ) : (
                  <span className="size-3.5 rounded-full bg-white" />
                )}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  aria-label={playing ? 'Pause playback' : 'Preview recording'}
                  onClick={() => {
                    const video = videoRef.current;
                    if (!video) return;
                    if (playing) {
                      video.pause();
                      setPlaying(false);
                    } else {
                      void video.play();
                      setPlaying(true);
                    }
                  }}
                  className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-white/90 text-black transition hover:bg-white"
                >
                  {playing ? (
                    <Pause size={14} fill="currentColor" />
                  ) : (
                    <Play size={14} fill="currentColor" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label="Delete recording"
                  onClick={discardTake}
                  className="flex size-8 cursor-pointer items-center justify-center rounded-[10px] bg-[#e5484d]/20 text-[#ff6369] transition hover:bg-[#e5484d]/30"
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {(error || shownUploadError) && (
        <div className="flex flex-col items-center gap-0.5">
          <p className="text-center text-[13px] leading-5 font-medium text-[#ff6369]">
            {error?.title ?? shownUploadError}
          </p>
          {error?.hint && (
            <p className="text-center text-[12px] leading-4 text-[#b0b4ba]">
              {error.hint}
            </p>
          )}
        </div>
      )}
      <ConfirmButton
        disabled={!canConfirm}
        busy={busy}
        onClick={() => {
          if (!taken) return;
          // 不在这里停摄像头:上传失败弹框不关,删掉重录还要用这条流;
          // 成功后面板卸载弹框,卸载 effect 会 teardown。
          setSubmitted(true);
          onConfirm(taken.file);
        }}
      />
    </DialogShell>
  );
}
