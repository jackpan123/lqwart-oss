'use client';

/**
 * 结构:全屏视口(泼溅/全景球漫游)+ 左上返回胶囊(世界名)+ 右上 ⓘ / Control
 * 键位表(与 Shots 相册同锚位互斥)+ 底部拍摄栏(Character library 大卡面板 /
 * 已选角色 @chips / 场景描述 / 焦距刻度尺 / 画幅 / Auto enhance / Take Shot)。
 *
 * (拍摄栏 + Shots 相册就位),只有 Templates 的 Enter(纯漫游)才是中央
 * 「Take Shots」按钮态,Esc 收起。
 *
 * Cast in Scene 与 3D World Cam 是同一个工作台:唯一差异是 cast 模式默认
 *
 * Take Shot 三态(world-forms.ts worldShotTier,与提交/实扣同一函数):
 *   0  enhance 关 + 无描述 + 仅截帧 → 免积分纯截帧,直接进资产库(无 job);
 *   1× 正常 seedream edit 重绘单;
 *   2× enhance 开 + 多参考(角色/摆位)→ world.shot_cast 影子行(迁移 0070)。
 * 价签按同一函数实时变,0 档不渲染 ✦ 芯片。
 *
 * 招牌能力:角色卡可从库里**拖进取景视口摆位**(80×80 贴片,可再拖/删),
 * Take Shot 时把贴片按位置合成到截帧副本上作 position_reference 第二参考图
 *
 * 官方世界模板(?template= 或域页覆盖层)走 templateWorld 只读漫游;
 * 域页 Choose a World 选中的用户世界走 initialWorld(同页覆盖层,不跳路由)。
 */
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import {
  Aperture,
  Camera,
  ChevronDown,
  Info,
  Keyboard,
  Loader2,
  Minus,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { useRouter } from '@/core/i18n/navigation';
import { worldShotTier } from '@/config/tools/world-forms';
import { fetchWorldShots } from '@/shared/blocks/characters-worlds/world-shots';
import { assetUrl, corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';
import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/shared/components/ui/tooltip';
import { useAppContext } from '@/shared/contexts/app';
import type {
  CreativeEntity,
  WorldShot,
} from '@/shared/contracts/creative-entities';

import {
  DEFAULT_LENS_MM,
  fovToLens,
  LENS_FOV_TABLE,
  lensToFov,
  WORLD_CAM_CHARACTER_LIBRARY_ICON,
  WORLD_SHOT_ASPECTS,
  type WorldSuiteModels,
} from './data';
import { framingRect, PanoViewer, type WorldViewerHandle } from './pano-viewer';
import { SplatViewer } from './splat-viewer';
import { submitWorldJob, worldSubmitErrorMessage } from './submit';
import { useJobPoll } from './use-job-poll';
import {
  listWorlds,
  reconcileWorlds,
  saveShotToLibrary,
  uploadShotCapture,
  type WorldEntity,
} from './world-entities';

/**
 * 官方世界模板的只读漫游输入(`/suite/3d-world-cam?template={id}` 深链,或
 * 域页 Templates/选择器的同页覆盖层):有它就不读 `?world=`、不拉用户世界,
 * 直接喂给漫游视口(有 .spz 走泼溅,否则全景球);Take Shot 照常可用。
 */
export interface TemplateWorld {
  /** 返回胶囊显示的模板名。 */
  name: string;
  /** 等距柱状全景(我们 R2 的公开 URL)—— 没有 .spz 时的回退底座。 */
  panoUrl: string;
  /**
   * 高斯泼溅(.spz,full_res 档)。有它就走 SplatViewer 渲染真 3D 场景;42 个官方
   * 退回 panoUrl 的贴图球(糊,但不至于打不开)。
   */
  splatUrl: string | null;
  splatPreviewUrl: string | null;
}

const CONTROL_ROWS: { label: string; keys: string[] }[] = [
  { label: 'Move forward', keys: ['W', '↑'] },
  { label: 'Move left', keys: ['A', '←'] },
  { label: 'Move backward', keys: ['S', '↓'] },
  { label: 'Move right', keys: ['D', '→'] },
  { label: 'Move up', keys: ['E', 'Space'] },
  { label: 'Move down', keys: ['Q'] },
  { label: 'Move faster', keys: ['Shift'] },
  { label: 'Move slower', keys: ['Shift + Alt / ⌥'] },
  { label: 'Change FOV', keys: ['[', ']'] },
  { label: 'Return to origin', keys: ['0'] },
];

/** 漫游相机 FOV 的值域(= 焦距查表两端;`[`/`]` 与刻度尺共用)。 */
const FOV_MIN = 30;
const FOV_MAX = 120;

/** 取景视口上的角色摆位贴片(80×80,坐标是贴片左上角、相对整个视口)。 */
interface SceneChip {
  id: string;
  x: number;
  y: number;
}

const CHARACTER_DRAG_MIME = 'application/x-character';

function aspectValue(aspect: string): number {
  const [w, h] = aspect.split(':').map(Number);
  return w / h;
}

/**
 * 同式 —— 尺子上相邻两档间距相等,不是按 mm 线性)。
 */
function lensToRulerPos(lensMm: number): number {
  const fov = Math.max(FOV_MIN, Math.min(FOV_MAX, lensToFov(lensMm)));
  const t = LENS_FOV_TABLE;
  for (let i = 0; i < t.length - 1; i += 1) {
    const a = t[i][1];
    const n = t[i + 1][1];
    if (fov <= a && fov >= n) return (i + (a - fov) / (a - n)) / (t.length - 1);
  }
  return fov > t[0][1] ? 0 : 1;
}

/** 刻度尺位置 0..1 → 焦距(lensToRulerPos 的反函数)。 */
function rulerPosToLens(pos: number): number {
  const t = LENS_FOV_TABLE;
  const clamped = Math.max(0, Math.min(1, pos));
  const seg = Math.min(t.length - 2, Math.floor(clamped * (t.length - 1)));
  const frac = clamped * (t.length - 1) - seg;
  const a = t[seg][1];
  const n = t[seg + 1][1];
  const fov = a - frac * (a - n);
  return Math.round(fovToLens(fov));
}

/**
 * 白噪声 80ms 过 4kHz bandpass(Q 0.8,增益 0.6 → 0.001 指数衰减)+
 * 150→60Hz 正弦低频 40ms(增益 0.4 → 0.001 / 50ms)。
 */
let shutterCtx: AudioContext | null = null;
function shutterInto(ctx: AudioContext) {
  const t = ctx.currentTime;
  const buffer = ctx.createBuffer(1, 0.08 * ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = 2 * Math.random() - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = buffer;
  const bandpass = ctx.createBiquadFilter();
  bandpass.type = 'bandpass';
  bandpass.frequency.value = 4000;
  bandpass.Q.value = 0.8;
  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.6, t);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
  noise.connect(bandpass);
  bandpass.connect(noiseGain);
  noiseGain.connect(ctx.destination);
  noise.start(t);
  noise.stop(t + 0.08);
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(150, t);
  osc.frequency.exponentialRampToValueAtTime(60, t + 0.04);
  const oscGain = ctx.createGain();
  oscGain.gain.setValueAtTime(0.4, t);
  oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
  osc.connect(oscGain);
  oscGain.connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.05);
}
function playShutterSound() {
  try {
    if (!shutterCtx || shutterCtx.state === 'closed')
      shutterCtx = new AudioContext();
    const ctx = shutterCtx;
    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => shutterInto(ctx))
        .catch(() => undefined);
      return;
    }
    shutterInto(ctx);
  } catch {
    // 没有声音设备/权限就静默 —— 快门声是反馈锦上花,不该拦拍摄。
  }
}

/**
 * 截帧副本上,作 position_reference 第二参考图。坐标链:贴片中心(视口 CSS 坐标)
 * m/f 同款)。角色图必须走 corsSafeUrl,否则 CF 缓存键坑把画布污染成 SecurityError。
 */
async function composePositionReference(
  captureBlob: Blob,
  chips: readonly SceneChip[],
  thumbs: ReadonlyMap<string, string>,
  frame: { x: number; y: number; w: number; h: number }
): Promise<Blob | null> {
  if (chips.length === 0 || frame.w < 1 || frame.h < 1) return null;
  const loadImage = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new window.Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('image load failed'));
      img.src = src;
    });
  try {
    const base = await loadImage(URL.createObjectURL(captureBlob));
    const canvas = document.createElement('canvas');
    canvas.width = base.width;
    canvas.height = base.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(base, 0, 0);
    URL.revokeObjectURL(base.src);
    const sx = canvas.width / frame.w;
    const sy = canvas.height / frame.h;
    const loaded = await Promise.all(
      chips.map(async (chip) => {
        const thumb = thumbs.get(chip.id);
        if (!thumb) return null;
        try {
          return { chip, img: await loadImage(corsSafeUrl(thumb)) };
        } catch {
          return null;
        }
      })
    );
    for (const entry of loaded) {
      if (!entry) continue;
      const { chip, img } = entry;
      // 贴片中心(+40)映射进截帧;落在框外的自然画到画布外,等于不出现。
      const cx = (chip.x + 40 - frame.x) * sx;
      const cy = (chip.y + 40 - frame.y) * sy;
      const w = 80 * sx;
      const h = 80 * sy;
      const square = Math.min(img.width, img.height);
      const offX = (img.width - square) / 2;
      const offY = (img.height - square) / 2;
      ctx.drawImage(
        img,
        offX,
        offY,
        square,
        square,
        cx - w / 2,
        cy - h / 2,
        w,
        h
      );
    }
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/png')
    );
  } catch {
    return null;
  }
}

/** 会话内一张 shot:AI 单(轮询追单)或免费裸截帧(已有 URL)。 */
type SessionShot =
  | { key: string; kind: 'job'; jobId: string }
  | { key: string; kind: 'free'; url: string };

/** 单张 AI shot 的追单格(Shots 相册)。 */
function ShotTile({ jobId }: { jobId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const poll = useJobPoll(jobId, {
    onSettled: (view) => {
      if (view.status === 'completed' && view.assetRefs[0]) {
        const assetHref = assetUrl(view.assetRefs[0]);
        if (assetHref) {
          setUrl(assetHref);
          return;
        }
      }
      setFailed(true);
    },
  });
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-[10px] border border-white/[0.1] bg-black/60">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element -- 成片缩略 */}
          <img src={url} alt="" className="size-full object-cover" />
        </a>
      ) : failed ? (
        <span className="flex size-full items-center justify-center text-[10px] text-[#ff8a8a]">
          Failed · refunded
        </span>
      ) : (
        <span className="flex size-full items-center justify-center text-white/70">
          <Loader2 size={14} className="animate-spin" />
        </span>
      )}
      {!url && !failed && poll.status !== 'idle' && (
        <span className="absolute bottom-1 left-1.5 text-[9px] text-white/50">
          Enhancing…
        </span>
      )}
    </div>
  );
}

function SceneChipTile({
  chip,
  thumb,
  hostRef,
  onMove,
  onRemove,
}: {
  chip: SceneChip;
  thumb: string | null;
  hostRef: RefObject<HTMLDivElement | null>;
  onMove: (id: string, x: number, y: number) => void;
  onRemove: (id: string) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const start = useRef({ clientX: 0, clientY: 0, left: 0, top: 0 });

  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      const host = hostRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      const dx = e.clientX - start.current.clientX;
      const dy = e.clientY - start.current.clientY;
      onMove(
        chip.id,
        Math.max(0, Math.min(rect.width - 80, start.current.left + dx)),
        Math.max(0, Math.min(rect.height - 80, start.current.top + dy))
      );
    };
    const up = () => setDragging(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [dragging, chip.id, hostRef, onMove]);

  return (
    <div
      className={`group pointer-events-auto absolute z-10 flex cursor-grab flex-col overflow-hidden rounded-xl border border-white/[0.2] bg-[#141516] shadow-lg active:cursor-grabbing ${
        dragging ? 'ring-2 ring-[#fb23c2]' : ''
      }`}
      style={{ width: 80, height: 80, left: chip.x, top: chip.y }}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
        start.current = {
          clientX: e.clientX,
          clientY: e.clientY,
          left: chip.x,
          top: chip.y,
        };
      }}
    >
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element -- 摆位贴片
        <img
          src={thumb}
          alt=""
          className="pointer-events-none size-full rounded-xl object-cover"
          draggable={false}
        />
      ) : (
        <span className="size-full bg-[#1b1d1f]" />
      )}
      <button
        type="button"
        aria-label="Remove character"
        onClick={(e) => {
          e.stopPropagation();
          onRemove(chip.id);
        }}
        className="absolute top-0.5 right-0.5 z-10 flex size-5 cursor-pointer items-center justify-center rounded-full border border-white/[0.15] bg-[#212327] p-0.5 opacity-0 transition-opacity group-hover:opacity-100"
      >
        <X size={11} className="text-white" />
      </button>
    </div>
  );
}

function WorldCamInner({
  mode,
  models,
  templateWorld = null,
  initialWorld = null,
  autoTakeShots = false,
  onExit,
}: {
  mode: 'cam' | 'cast';
  models: WorldSuiteModels;
  templateWorld?: TemplateWorld | null;
  /** 域页 Choose a World 选中的用户世界(同页覆盖层,不再 router.push)。 */
  initialWorld?: WorldEntity | null;
  /** 经工具入口进来 = true:世界加载完直接落拍摄态并展开 Shots 相册。 */
  autoTakeShots?: boolean;
  onExit?: () => void;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const worldId = params.get('world');
  const { user, setIsShowSignModal } = useAppContext();

  const [world, setWorld] = useState<WorldEntity | null>(initialWorld);
  const [loadState, setLoadState] = useState<'loading' | 'missing' | 'ok'>(
    templateWorld || initialWorld?.world?.panoR2Key ? 'ok' : 'loading'
  );

  const viewerRef = useRef<WorldViewerHandle | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const albumRef = useRef<HTMLDivElement | null>(null);

  const [barOpen, setBarOpen] = useState(false);
  const [sidePanel, setSidePanel] = useState<
    'album' | 'control' | 'info' | null
  >('control');
  const [prompt, setPrompt] = useState('');
  const [lensMm, setLensMm] = useState(DEFAULT_LENS_MM);
  const [aspect, setAspect] = useState<string>('16:9');
  const [autoEnhance, setAutoEnhance] = useState(Boolean(models.shot));
  const [panel, setPanel] = useState<'lens' | 'aspect' | null>(null);
  const [charOpen, setCharOpen] = useState(
    mode === 'cast' && Boolean(models.shot)
  );
  /** null = 角色列表还在拉(8 格骨架);[] = 真没有。 */
  const [characters, setCharacters] = useState<CreativeEntity[] | null>(null);
  const [castIds, setCastIds] = useState<string[]>([]);
  const [chips, setChips] = useState<SceneChip[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [shots, setShots] = useState<SessionShot[]>([]);
  const [history, setHistory] = useState<WorldShot[]>([]);
  const [shooting, setShooting] = useState(false);
  const [flash, setFlash] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState({ x: 0, y: 0, w: 0, h: 0 });

  // —— 世界装载:list + reconcile(building → ready 的断线补账顺路完成)——
  useEffect(() => {
    // 模板世界 / 域页覆盖层给的实体:全景在手,不读 ?world=、不拉列表。
    if (templateWorld || initialWorld) return;
    if (!worldId) {
      //(页面层已 redirect,这里兜的是客户端导航进来的边角)。
      setLoadState('missing');
      return;
    }
    let cancelled = false;
    void listWorlds()
      .then(reconcileWorlds)
      .then((worlds) => {
        if (cancelled) return;
        const hit = worlds.find((w) => w.id === worldId) ?? null;
        setWorld(hit);
        setLoadState(hit?.world?.panoR2Key ? 'ok' : 'missing');
      })
      .catch(() => {
        if (!cancelled) setLoadState('missing');
      });
    return () => {
      cancelled = true;
    };
  }, [worldId, templateWorld, initialWorld]);

  useEffect(() => {
    if (loadState !== 'missing') return;
    if (onExit) {
      onExit();
      return;
    }
    router.replace(
      `/suite/world?tool=${mode === 'cast' ? 'take-photo' : 'create-3d-world'}`
    );
  }, [loadState, onExit, router, mode]);

  // —— 经工具入口:世界加载完直接落拍摄态 + 展开 Shots 相册(autoTakeShots)——
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!autoTakeShots || autoOpened.current || loadState !== 'ok') return;
    autoOpened.current = true;
    setBarOpen(true);
    setSidePanel('album');
  }, [autoTakeShots, loadState]);

  // —— 角色库(Cast in Scene 的 @ 语义;cam 模式也可展开)——
  useEffect(() => {
    void fetch('/api/creative-entities?kind=character', { cache: 'no-store' })
      .then((res) => res.json())
      .then((payload: { data?: { entities?: CreativeEntity[] } }) => {
        setCharacters(payload?.data?.entities ?? []);
      })
      .catch(() => setCharacters([]));
  }, []);

  // —— 本世界的历史 shots(跨会话相册;模板世界没有 worldId,只有会话条)——
  const persistedWorldId = world?.id ?? null;
  useEffect(() => {
    if (!persistedWorldId || !user) return;
    let cancelled = false;
    void fetchWorldShots().then((all) => {
      if (cancelled) return;
      setHistory(all.filter((shot) => shot.worldId === persistedWorldId));
    });
    return () => {
      cancelled = true;
    };
  }, [persistedWorldId, user]);

  // —— 取景框几何:与截帧同一函数,窗口变化跟着走 ——
  useEffect(() => {
    const update = () => {
      const host = hostRef.current;
      if (!host) return;
      setFrame(
        framingRect(host.clientWidth, host.clientHeight, aspectValue(aspect))
      );
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [aspect, barOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPanel(null);
        setBarOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    viewerRef.current?.setFov(lensToFov(lensMm));
  }, [lensMm]);

  const panoSrc = useMemo(() => {
    if (templateWorld) return templateWorld.panoUrl;
    const key = world?.world?.panoR2Key;
    return key ? assetUrl(key) : null;
  }, [world, templateWorld]);

  /**
   * 用户自建世界目前只有全景 —— Create World 走 HunyuanWorld,它不出泼溅。
   */
  const splatSrc = templateWorld?.splatUrl ?? null;
  const splatPreviewSrc = templateWorld?.splatPreviewUrl ?? null;

  const selectedCast = useMemo(
    () => (characters ?? []).filter((c) => castIds.includes(c.id)),
    [characters, castIds]
  );
  const castRefs = useMemo(
    () => selectedCast.flatMap((c) => c.refs.slice(0, 2)),
    [selectedCast]
  );
  /** 角色 id → 缩略图(贴片与合成共用)。 */
  const thumbById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of characters ?? []) if (c.thumbUrl) map.set(c.id, c.thumbUrl);
    return map;
  }, [characters]);

  /**
   * 三态计价的档位(world-forms.ts 同一函数 —— 价签、免费档判定、提交路由
   * 三处一个真相)。referenceCount 与提交的 imageUrls 同口径:截帧 1 +
   * 摆位合成图(有贴片才有)+ 角色参考图。
   */
  const tier = worldShotTier({
    autoEnhance,
    hasPrompt: prompt.trim().length > 0,
    referenceCount: 1 + (chips.length > 0 ? 1 : 0) + castRefs.length,
  });
  const tierCredits =
    tier === 0
      ? null
      : tier === 2
        ? (models.shotCast?.credits ?? models.shot?.credits ?? null)
        : (models.shot?.credits ?? null);

  const toggleCast = useCallback((id: string) => {
    setCastIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 10) {
        toast.error('Maximum 10 characters allowed');
        return prev;
      }
      return [...prev, id];
    });
  }, []);

  const moveChip = useCallback((id: string, x: number, y: number) => {
    setChips((prev) => prev.map((c) => (c.id === id ? { ...c, x, y } : c)));
  }, []);
  const removeChip = useCallback((id: string) => {
    setChips((prev) => prev.filter((c) => c.id !== id));
  }, []);

  const flyToAlbum = useCallback(
    (blob: Blob) => {
      const host = hostRef.current;
      if (!host) return;
      const rect = framingRect(
        host.clientWidth,
        host.clientHeight,
        aspectValue(aspect)
      );
      const target = albumRef.current?.getBoundingClientRect() ?? {
        left: host.clientWidth - 48,
        top: 84,
        width: 24,
        height: 24,
      };
      const img = document.createElement('img');
      const url = URL.createObjectURL(blob);
      img.src = url;
      img.style.cssText = `position:absolute;left:${rect.x}px;top:${rect.y}px;width:${rect.w}px;height:${rect.h}px;object-fit:cover;z-index:70;pointer-events:none;border-radius:8px;`;
      host.appendChild(img);
      const scale = Math.max(0.06, Math.min(target.width / rect.w, 0.18));
      const dx = target.left + target.width / 2 - (rect.x + rect.w / 2);
      const dy = target.top + target.height / 2 - (rect.y + rect.h / 2);
      const anim = img.animate(
        [
          {
            transform: 'translate(0px, 0px) scale(1)',
            opacity: 1,
            easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
          },
          {
            transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
            opacity: 1,
            offset: 0.62,
            easing: 'linear',
          },
          {
            transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
            opacity: 1,
            offset: 0.84,
            easing: 'ease-out',
          },
          {
            transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
            opacity: 0,
          },
        ],
        { duration: 1000, fill: 'forwards' }
      );
      const cleanup = () => {
        img.remove();
        URL.revokeObjectURL(url);
      };
      anim.onfinish = cleanup;
      anim.oncancel = cleanup;
    },
    [aspect]
  );

  const takeShot = useCallback(async () => {
    if (!user) {
      // 模板世界的 Enter 不要求登录(公开全景),但 Take Shot 要上传 + 扣积分:
      // 匿名点下去只会拿到一句「Upload failed」死胡同 —— 直接拉登录弹窗。
      setIsShowSignModal(true);
      return;
    }
    if ((tier !== 0 && !models.shot) || shooting) return;
    setError(null);
    setShooting(true);
    // 快门三件套:黑闪 100ms + WebAudio 快门声(拍没拍到不再只靠盯角落)。
    playShutterSound();
    setFlash(true);
    setTimeout(() => setFlash(false), 100);
    try {
      const blob = await viewerRef.current?.capture(aspectValue(aspect));
      if (!blob) {
        setError("Couldn't capture the view — reload the page and try again.");
        return;
      }
      flyToAlbum(blob);
      setSidePanel('album');

      if (tier === 0) {
        /*
         * 免费档:enhance 关 + 无描述 + 仅截帧 —— 不提交 job,截帧原样进
         */
        const savedUrl = await saveShotToLibrary(blob);
        if (!savedUrl) {
          setError('Upload failed — try again.');
          return;
        }
        setShots((prev) => [
          { key: `free-${Date.now()}`, kind: 'free', url: savedUrl },
          ...prev,
        ]);
        return;
      }

      if (!models.shot) return;
      const shotUrl = await uploadShotCapture(blob);
      if (!shotUrl) {
        setError('Upload failed — try again.');
        return;
      }
      let positionUrl: string | null = null;
      if (chips.length > 0) {
        const positionBlob = await composePositionReference(
          blob,
          chips,
          thumbById,
          framingRect(
            hostRef.current?.clientWidth ?? 0,
            hostRef.current?.clientHeight ?? 0,
            aspectValue(aspect)
          )
        );
        if (positionBlob) positionUrl = await uploadShotCapture(positionBlob);
      }
      const castNames = selectedCast.map((c) => c.name);
      const parts = [
        autoEnhance
          ? 'Re-render this scene as a photorealistic, highly detailed photograph. Preserve the exact camera angle, composition and scene content of the first reference image.'
          : 'Render this scene, preserving the exact camera angle, composition and content of the first reference image.',
        castNames.length > 0
          ? `Naturally place the following character${castNames.length > 1 ? 's' : ''} into the scene: ${castNames.join(', ')} (shown in the additional reference images). Match the scene lighting and scale.`
          : '',
        positionUrl
          ? 'The position_reference image marks where each character should stand — follow those placements.'
          : '',
        prompt.trim(),
        `Shot on a ${lensMm}mm lens.`,
      ].filter(Boolean);
      const res = await submitWorldJob({
        tool: 'take-photo',
        canonicalId: models.shot.slug,
        prompt: parts.join(' '),
        imageUrls: [
          shotUrl,
          ...(positionUrl ? [positionUrl] : []),
          ...castRefs,
        ],
        aspectRatio: aspect,
        autoEnhance,
        toolParams: { worldId: world?.id, lensMm },
      });
      if ('jobId' in res) {
        setShots((prev) => [
          { key: res.jobId, kind: 'job', jobId: res.jobId },
          ...prev,
        ]);
      } else {
        setError(worldSubmitErrorMessage(res.errorCode));
      }
    } finally {
      setShooting(false);
    }
  }, [
    user,
    setIsShowSignModal,
    models.shot,
    shooting,
    aspect,
    autoEnhance,
    prompt,
    lensMm,
    castRefs,
    selectedCast,
    chips,
    thumbById,
    tier,
    world,
    flyToAlbum,
  ]);

  // —— 焦距刻度尺的指针换算 ——
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const rulerPick = useCallback((clientX: number) => {
    const el = rulerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1) return;
    setLensMm(rulerPosToLens((clientX - rect.left) / rect.width));
  }, []);
  const [rulerDragging, setRulerDragging] = useState(false);
  useEffect(() => {
    if (!rulerDragging) return;
    const move = (e: PointerEvent) => rulerPick(e.clientX);
    const up = () => setRulerDragging(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [rulerDragging, rulerPick]);
  const stepFov = useCallback((delta: number) => {
    setLensMm((mm) => {
      const next = Math.max(FOV_MIN, Math.min(FOV_MAX, lensToFov(mm) + delta));
      return Math.round(fovToLens(next));
    });
  }, []);

  const shotCount = shots.length + history.length;

  return (
    <div ref={hostRef} className="fixed inset-0 z-[60] bg-black">
      {splatSrc && loadState === 'ok' ? (
        <SplatViewer
          ref={viewerRef}
          src={splatSrc}
          previewSrc={splatPreviewSrc}
          enableKeys
          initialFov={lensToFov(DEFAULT_LENS_MM)}
          className="absolute inset-0"
        />
      ) : panoSrc && loadState === 'ok' ? (
        <PanoViewer
          ref={viewerRef}
          src={panoSrc}
          enableKeys
          initialFov={lensToFov(DEFAULT_LENS_MM)}
          className="absolute inset-0"
        />
      ) : (
        <div className="flex size-full items-center justify-center text-[#696e77]">
          {loadState === 'loading' ? (
            <Loader2 size={22} className="animate-spin" />
          ) : null}
        </div>
      )}

      {barOpen && frame.w > 0 && (
        <div
          className="pointer-events-none absolute rounded-[2px] border border-white/40"
          style={{
            left: frame.x,
            top: frame.y,
            width: frame.w,
            height: frame.h,
            boxShadow: '0 0 0 9999px rgba(0,0,0,0.4)',
          }}
        >
          {/* 快门黑闪(100ms 淡出)。 */}
          <span
            className="pointer-events-none absolute inset-0 bg-black transition-opacity duration-100"
            style={{ opacity: flash ? 0.9 : 0 }}
          />
        </div>
      )}

      {/* 角色摆位 drop zone + 贴片层(拖拽时才接事件,平时全透)。 */}
      {barOpen && (
        <div
          className={`absolute inset-0 z-[5] ${dragActive ? 'pointer-events-auto' : 'pointer-events-none'}`}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const raw = e.dataTransfer.getData(CHARACTER_DRAG_MIME);
            if (!raw) return;
            try {
              const parsed = JSON.parse(raw) as { id?: string };
              const id = parsed?.id;
              if (!id || chips.some((c) => c.id === id)) return;
              const host = hostRef.current;
              if (!host) return;
              const rect = host.getBoundingClientRect();
              setChips((prev) => [
                ...prev,
                {
                  id,
                  x: Math.max(
                    0,
                    Math.min(rect.width - 80, e.clientX - rect.left - 40)
                  ),
                  y: Math.max(
                    0,
                    Math.min(rect.height - 80, e.clientY - rect.top - 40)
                  ),
                },
              ]);
            } catch {
              // 非法拖入载荷:当没发生。
            }
          }}
        >
          {chips.map((chip) => (
            <SceneChipTile
              key={chip.id}
              chip={chip}
              thumb={thumbById.get(chip.id) ?? null}
              hostRef={hostRef}
              onMove={moveChip}
              onRemove={removeChip}
            />
          ))}
        </div>
      )}

      {/* 左上返回胶囊(世界名)。 */}
      <button
        type="button"
        data-testid="world-cam-back"
        onClick={() => (onExit ? onExit() : router.push('/suite/world'))}
        className="absolute top-4 left-4 flex cursor-pointer items-center gap-1.5 rounded-full bg-[#141516]/90 px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#212327]"
      >
        ‹ {templateWorld?.name ?? world?.name ?? 'World'}
      </button>

      {/* 右上:ⓘ(世界信息)+ Control 开关 —— 与 Shots 相册同锚位互斥。 */}
      <div className="absolute top-4 right-4 z-10 flex items-center gap-2">
        <button
          type="button"
          aria-label="World info"
          data-testid="world-cam-info"
          onClick={() =>
            setSidePanel((open) => (open === 'info' ? null : 'info'))
          }
          className={`cursor-pointer rounded-[10px] p-2.5 transition-colors ${
            sidePanel === 'info'
              ? 'bg-white/[0.16] text-white'
              : 'text-[#9ba1a6] hover:text-white'
          }`}
        >
          <Info size={17} />
        </button>
        <button
          type="button"
          aria-label="Toggle controls"
          onClick={() =>
            setSidePanel((open) => (open === 'control' ? null : 'control'))
          }
          className={`cursor-pointer rounded-[10px] p-2.5 transition-colors ${
            sidePanel === 'control'
              ? 'bg-white/[0.16] text-white'
              : 'text-[#9ba1a6] hover:text-white'
          }`}
        >
          <Keyboard size={17} />
        </button>
      </div>

      {/* Control 键位表面板。 */}
      {sidePanel === 'control' && (
        <div className="absolute top-[76px] right-3 z-20 w-[330px] rounded-[14px] bg-[#141516]/95 p-4 backdrop-blur">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[15px] font-semibold text-white">
              Control
            </span>
            <button
              type="button"
              aria-label="Close controls"
              onClick={() => setSidePanel(null)}
              className="cursor-pointer text-[#9ba1a6] hover:text-white"
            >
              <X size={15} />
            </button>
          </div>
          <div className="flex flex-col gap-2.5">
            {CONTROL_ROWS.map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between text-[13px] text-[#d5d8dc]"
              >
                <span>{row.label}</span>
                <span className="flex gap-1.5">
                  {row.keys.map((key) => (
                    <kbd
                      key={key}
                      className="rounded-[6px] bg-white/[0.1] px-2 py-0.5 text-[12px] text-white"
                    >
                      {key}
                    </kbd>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {sidePanel === 'info' && (
        <div className="absolute top-[76px] right-3 z-20 w-[330px] overflow-hidden rounded-[14px] bg-[#141516]/95 backdrop-blur">
          <div className="relative aspect-video w-full bg-black/40">
            {(templateWorld?.panoUrl ?? world?.thumbUrl) && (
              // eslint-disable-next-line @next/next/no-img-element -- 世界封面
              <img
                src={templateWorld?.panoUrl ?? world?.thumbUrl ?? ''}
                alt=""
                className="size-full object-cover"
              />
            )}
            <button
              type="button"
              aria-label="Close info"
              onClick={() => setSidePanel(null)}
              className="absolute top-2 right-2 cursor-pointer rounded-full bg-black/60 p-1.5 text-white/80 hover:text-white"
            >
              <X size={13} />
            </button>
          </div>
          <div className="flex flex-col gap-1.5 p-4">
            <span className="text-[14px] font-semibold text-white">
              {templateWorld?.name ?? world?.name ?? 'World'}
            </span>
            {(world?.description ?? '') && (
              <>
                <span className="text-[10px] font-semibold tracking-[0.08em] text-[#696e77]">
                  PROMPT
                </span>
                <p className="max-h-40 overflow-y-auto text-[12px] leading-5 text-[#d5d8dc]">
                  {world?.description}
                </p>
              </>
            )}
            {world?.createdAt ? (
              <span className="text-[11px] text-[#696e77]">
                {new Date(world.createdAt).toLocaleDateString()}
              </span>
            ) : null}
          </div>
        </div>
      )}

      {/* Shots 相册(按世界持久;历史 + 会话内新拍,新拍在前)。 */}
      {sidePanel === 'album' && (
        <div
          ref={albumRef}
          className="absolute top-[76px] right-3 z-10 flex max-h-[calc(100%-380px)] w-[236px] flex-col overflow-hidden rounded-[12px] bg-[#141516]/90 backdrop-blur"
        >
          <div className="flex shrink-0 items-center gap-1.5 px-3 py-2">
            <span className="text-[13px] leading-5 font-medium whitespace-nowrap text-white">
              Shots ({shotCount})
            </span>
            <button
              type="button"
              aria-label="Collapse shots"
              onClick={() => setSidePanel(null)}
              className="ml-auto cursor-pointer rounded p-1 text-[#9ba1a6] hover:text-white"
            >
              <X size={13} />
            </button>
          </div>
          {shotCount === 0 && (
            <p className="px-3 pb-3 text-[11px] leading-4 tracking-[0.01em] text-[#9ba1a6]">
              Take shots to generate a consistent video story
            </p>
          )}
          {shotCount > 0 && (
            <div className="flex min-h-0 flex-col gap-2 overflow-y-auto px-3 pb-3">
              {shots.map((shot) =>
                shot.kind === 'job' ? (
                  <ShotTile key={shot.key} jobId={shot.jobId} />
                ) : (
                  <a
                    key={shot.key}
                    href={shot.url}
                    target="_blank"
                    rel="noreferrer"
                    className="relative block aspect-video w-full overflow-hidden rounded-[10px] border border-white/[0.1] bg-black/60"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- 免费截帧 */}
                    <img
                      src={shot.url}
                      alt=""
                      className="size-full object-cover"
                    />
                  </a>
                )
              )}
              {history.map((shot) => (
                <a
                  key={shot.asset.id}
                  href={shot.asset.url}
                  target="_blank"
                  rel="noreferrer"
                  className="relative block aspect-video w-full overflow-hidden rounded-[10px] border border-white/[0.1] bg-black/60"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- 历史成片 */}
                  <img
                    src={shot.asset.thumbUrl ?? shot.asset.url}
                    alt=""
                    className="size-full object-cover"
                  />
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {!barOpen && loadState === 'ok' && (
        <button
          type="button"
          data-testid="world-cam-open-bar"
          onClick={() => {
            setBarOpen(true);
            setSidePanel('album');
          }}
          className="absolute bottom-8 left-1/2 flex -translate-x-1/2 cursor-pointer flex-col items-center gap-2 text-white"
        >
          <span className="flex size-[86px] items-center justify-center rounded-full border-2 border-white/[0.16] bg-black transition-colors hover:bg-[#1b1d1f]">
            <Camera size={38} className="text-white" />
          </span>
          <span className="text-base font-medium drop-shadow">Take Shots</span>
        </button>
      )}

      {/* 拍摄栏。 */}
      {barOpen && (
        <div className="absolute inset-x-0 bottom-4 z-10 mx-auto w-[min(800px,92vw)]">
          {/* 焦距 / 画幅浮层(在栏上方;不用 AssetAnchoredPopover —— 这里是
              全屏页不是弹层,直接绝对定位,规避 fixed 后代被裁的老坑)。 */}
          {panel === 'lens' && (
            <div className="mb-2 w-fit rounded-[16px] bg-[#141516]/95 p-2 backdrop-blur">
              <div className="flex flex-col gap-1 rounded-[12px]">
                <div className="flex items-center justify-between p-2 text-[13px] leading-5 font-medium">
                  <span className="text-[#9ba1a6]">Focal Length</span>
                  <span className="text-white">{lensMm}mm</span>
                </div>
                {/* 刻度尺(61 根 tick,主/中/小三级;点击/拖拽扫动;两端
                    input[type=range] + 档位文字钮,形态整个不同。 */}
                <div className="flex items-start gap-1">
                  <button
                    type="button"
                    aria-label="Wider lens"
                    onClick={() => stepFov(15)}
                    className="flex h-[62px] w-6 shrink-0 cursor-pointer items-center justify-center rounded-[12px] bg-white/[0.08] text-white"
                  >
                    <Minus size={14} />
                  </button>
                  <div className="flex flex-col items-center gap-2 rounded-[12px] bg-white/[0.06] px-3 pt-3 pb-2">
                    <div
                      ref={rulerRef}
                      className="relative h-[18px] w-[288px] cursor-pointer"
                      onClick={(e) => rulerPick(e.clientX)}
                      onPointerDown={(e) => {
                        rulerPick(e.clientX);
                        setRulerDragging(true);
                      }}
                    >
                      {Array.from({ length: 61 }).map((_, i) => {
                        const major = i % 10 === 0;
                        const mid = i % 5 === 0 && !major;
                        return (
                          <span
                            key={i}
                            className={`absolute top-1/2 w-px -translate-y-1/2 ${
                              major
                                ? 'h-3 bg-white/70'
                                : mid
                                  ? 'h-2 bg-white/35'
                                  : 'h-1.5 bg-white/20'
                            }`}
                            style={{ left: `${(i / 60) * 100}%` }}
                          />
                        );
                      })}
                      <span
                        className="absolute top-0 h-full w-0.5 -translate-x-1/2 rounded-full bg-[#fb23c2]"
                        style={{ left: `${lensToRulerPos(lensMm) * 100}%` }}
                      />
                    </div>
                    <div className="flex w-[288px] items-center justify-between text-center text-[11px] leading-4 tracking-[0.1px] text-[#9ba1a6]">
                      {LENS_FOV_TABLE.map(([mm], i) => (
                        <button
                          key={mm}
                          type="button"
                          onClick={() => setLensMm(mm)}
                          className={`w-10 cursor-pointer transition-colors hover:text-white ${mm === lensMm ? 'text-[#fb23c2]' : ''}`}
                        >
                          {i === 0 || i === LENS_FOV_TABLE.length - 1
                            ? `${mm}mm`
                            : mm}
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Longer lens"
                    onClick={() => stepFov(-15)}
                    className="flex h-[62px] w-6 shrink-0 cursor-pointer items-center justify-center rounded-[12px] bg-white/[0.08] text-white"
                  >
                    <Plus size={14} />
                  </button>
                </div>
              </div>
            </div>
          )}
          {panel === 'aspect' && (
            <div className="mb-2 w-[390px] rounded-[14px] bg-[#141516]/95 p-4 backdrop-blur">
              <div className="mb-2 text-[13px] text-[#9ba1a6]">
                Aspect Ratio
              </div>
              <div className="flex gap-1.5">
                {WORLD_SHOT_ASPECTS.map((entry) => (
                  <button
                    key={entry}
                    type="button"
                    onClick={() => {
                      setAspect(entry);
                      setPanel(null);
                    }}
                    className={`flex flex-1 cursor-pointer flex-col items-center gap-1 rounded-[8px] px-1 py-1.5 text-[11px] transition-colors ${
                      aspect === entry
                        ? 'bg-white/[0.16] font-semibold text-white'
                        : 'text-[#9ba1a6] hover:text-white'
                    }`}
                  >
                    <span
                      className="border border-current"
                      style={{
                        width:
                          aspectValue(entry) >= 1
                            ? 18
                            : Math.round(18 * aspectValue(entry)),
                        height:
                          aspectValue(entry) >= 1
                            ? Math.round(18 / aspectValue(entry))
                            : 18,
                        borderRadius: 2,
                      }}
                    />
                    {entry}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-[16px] bg-[#141516]/95 backdrop-blur">
            {models.shot && (
              <button
                type="button"
                onClick={() => setCharOpen((open) => !open)}
                className="flex h-9 w-full cursor-pointer items-center gap-1.5 rounded-t-[12px] bg-white/[0.04] px-3 text-left"
              >
                <Image
                  src={WORLD_CAM_CHARACTER_LIBRARY_ICON}
                  alt=""
                  width={20}
                  height={20}
                  unoptimized
                  draggable={false}
                  className="size-5 shrink-0 object-contain drop-shadow-2xl"
                />
                <span className="shrink-0 text-[12px] leading-4 font-medium tracking-[0.05px] text-white">
                  Character library
                </span>
                <span className="flex-1 text-start text-[11px] leading-4 tracking-[0.1px] text-[#696e77]">
                  Add character to scene
                </span>
                <ChevronDown
                  size={16}
                  className={`shrink-0 text-[#d5d8dc] transition-transform ${charOpen ? '' : 'rotate-180'}`}
                />
              </button>
            )}
            <div
              className={`overflow-hidden px-2 transition-[height] duration-200 ease-out ${charOpen ? 'h-[130px] pb-2 md:h-[190px]' : 'h-0'}`}
            >
              {characters === null ? (
                <div className="scrollbar-none flex gap-1 overflow-x-auto px-1 pt-2">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div
                      key={i}
                      className="flex w-[80px] shrink-0 flex-col gap-1 md:w-[140px]"
                    >
                      <div className="aspect-square w-full animate-pulse rounded-xl bg-white/[0.06]" />
                      <div className="mx-auto h-3 w-10 animate-pulse rounded bg-white/[0.06]" />
                    </div>
                  ))}
                </div>
              ) : characters.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-8">
                  <p className="text-[13px] text-[#9ba1a6]">
                    No characters yet
                  </p>
                </div>
              ) : (
                <div className="scrollbar-none h-full overflow-x-auto overflow-y-hidden">
                  <div className="flex w-max items-start gap-1 px-1 pt-2">
                    {characters.map((entity) => {
                      const active = castIds.includes(entity.id);
                      return (
                        <div
                          key={entity.id}
                          className="w-[80px] shrink-0 md:w-[140px]"
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData(
                              CHARACTER_DRAG_MIME,
                              JSON.stringify({ id: entity.id })
                            );
                            e.dataTransfer.effectAllowed = 'copy';
                            setCharOpen(false);
                            setDragActive(true);
                          }}
                          onDragEnd={() => setDragActive(false)}
                        >
                          <button
                            type="button"
                            data-testid={`world-cast-${entity.id}`}
                            onClick={() => toggleCast(entity.id)}
                            className={`relative block aspect-square w-full cursor-pointer overflow-hidden rounded-xl border-2 transition-colors ${
                              active
                                ? 'border-[#fb23c2]'
                                : 'border-transparent hover:border-white/20'
                            }`}
                          >
                            {entity.thumbUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element -- 角色缩略
                              <img
                                src={entity.thumbUrl}
                                alt={entity.name}
                                draggable={false}
                                className="size-full object-cover"
                              />
                            ) : (
                              <span className="absolute inset-0 bg-[#1b1d1f]" />
                            )}
                          </button>
                          <p className="w-full truncate p-2 text-center text-[12px] leading-4 tracking-[0.05px] text-[#9ba1a6]">
                            {entity.name}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {selectedCast.length > 0 && (
              <div className="scrollbar-none flex items-center gap-0.5 overflow-x-auto px-4 pt-2.5 pr-1.5">
                {selectedCast.map((entity) => (
                  <div
                    key={entity.id}
                    className="relative flex size-[73px] shrink-0 flex-col items-center justify-end rounded-lg"
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg"
                    >
                      {entity.thumbUrl && (
                        // eslint-disable-next-line @next/next/no-img-element -- 已选角色
                        <img
                          src={entity.thumbUrl}
                          alt={entity.name}
                          className="size-full rounded-lg object-cover"
                        />
                      )}
                      <span className="absolute inset-0 rounded-lg bg-gradient-to-b from-transparent to-[rgba(0,0,0,0.8)]" />
                    </span>
                    <span className="relative z-[1] w-full truncate px-1 pb-1 text-center text-[11px] font-medium text-white">
                      @{entity.name}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${entity.name}`}
                      onClick={() => toggleCast(entity.id)}
                      className="absolute -top-1.5 -right-1.5 z-10 flex cursor-pointer items-center rounded-full border border-white/[0.15] bg-[#212327] p-0.5"
                    >
                      <X size={11} className="text-white" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* 场景描述。 */}
            {models.shot && (
              <div className="px-4 pt-1">
                {/*
                `minHeight` 48 = 原先 `rows={2}` 在 leading-6 下的两行高度。
              */}
                <PromptEditor
                  value={prompt}
                  onChange={setPrompt}
                  placeholder="Describe your scene… use @ to add characters"
                  ariaLabel="Describe your scene"
                  minHeight={48}
                  testId="world-shot-prompt"
                  className="text-[14px] leading-6 text-white"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    aria-label="Clear"
                    disabled={prompt.length === 0}
                    onClick={() => setPrompt('')}
                    className="cursor-pointer p-1 text-[#696e77] hover:text-white disabled:opacity-40"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            )}
            {/* 参数行。 */}
            <div className="flex items-center gap-2 px-4 pb-3">
              <button
                type="button"
                data-testid="world-lens"
                onClick={() => setPanel(panel === 'lens' ? null : 'lens')}
                className={`flex cursor-pointer items-center gap-1.5 rounded-[10px] px-2.5 py-1.5 text-[13px] transition-colors ${
                  panel === 'lens'
                    ? 'bg-white/[0.16] text-white'
                    : 'text-[#d5d8dc] hover:bg-white/[0.08]'
                }`}
              >
                <Aperture size={14} />
                {lensMm}mm
              </button>
              <button
                type="button"
                data-testid="world-aspect"
                onClick={() => setPanel(panel === 'aspect' ? null : 'aspect')}
                className={`flex cursor-pointer items-center gap-1.5 rounded-[10px] px-2.5 py-1.5 text-[13px] transition-colors ${
                  panel === 'aspect'
                    ? 'bg-white/[0.16] text-white'
                    : 'text-[#d5d8dc] hover:bg-white/[0.08]'
                }`}
              >
                <span
                  className="inline-block border border-current"
                  style={{ width: 15, height: 9, borderRadius: 2 }}
                />
                {aspect}
              </button>
              <span className="flex-1" />
              {models.shot && (
                <>
                  <span className="flex items-center gap-1.5 text-[13px] text-[#d5d8dc]">
                    Auto enhance shot
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label="What does Auto enhance do?"
                          className="cursor-default text-[#696e77]"
                        >
                          <Info size={12} />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-[260px]">
                        Enhance the shot to a crisp, high-resolution image via
                        AI, with polished details.
                      </TooltipContent>
                    </Tooltip>
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoEnhance}
                    data-testid="world-auto-enhance"
                    onClick={() => setAutoEnhance((v) => !v)}
                    className={`h-[22px] w-[38px] cursor-pointer rounded-full p-[3px] transition-colors ${
                      autoEnhance ? 'bg-[#fb23c2]' : 'bg-white/[0.16]'
                    }`}
                  >
                    <span
                      className={`block size-4 rounded-full bg-white transition-transform ${
                        autoEnhance ? 'translate-x-4' : ''
                      }`}
                    />
                  </button>
                </>
              )}
              {/* 价签 = worldShotTier 三态实时算:0 档只写 Take Shot 不带芯片
                 (免积分纯截帧),1×/2× 读 registry 投影 —— 与实扣同源。 */}
              <button
                type="button"
                data-testid="world-take-shot"
                disabled={
                  (tier !== 0 && !models.shot) || shooting || loadState !== 'ok'
                }
                onClick={() => void takeShot()}
                className="flex cursor-pointer items-center gap-1.5 rounded-[12px] bg-[#fb23c2] px-4 py-2.5 text-[14px] font-semibold text-white transition-colors hover:bg-[#e01fae] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {shooting && <Loader2 size={14} className="animate-spin" />}
                Take Shot
                {tierCredits != null && <span>✦{tierCredits}</span>}
              </button>
            </div>
          </div>
          {error && (
            <p className="mt-2 text-center text-[12px] text-[#ff7a7a]">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function WorldCamPage(props: {
  mode: 'cam' | 'cast';
  models: WorldSuiteModels;
  templateWorld?: TemplateWorld | null;
  /** 域页 Choose a World 选中的用户世界(同页覆盖层直开,不跳路由)。 */
  initialWorld?: WorldEntity | null;
  autoTakeShots?: boolean;
  /**
   * 作为**同页覆盖层**打开时(World 域的 Choose a World / Templates 的
   * 覆盖层;不给就是独立页(`?world=`/`?template=` 深链),返回胶囊走路由
   * 回 /suite/world。
   */
  onExit?: () => void;
}) {
  return (
    /* useSearchParams 必须包 Suspense(App Router 硬要求)。 */
    <Suspense fallback={<div className="fixed inset-0 z-[60] bg-black" />}>
      <WorldCamInner {...props} />
    </Suspense>
  );
}
