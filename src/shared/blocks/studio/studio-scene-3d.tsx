'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Eye,
  EyeOff,
  FolderOpen,
  Image as ImageIcon,
  Lock,
  Move,
  Redo2,
  Rotate3D,
  Scaling,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  UserRound,
  X,
} from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  defaultScene3D,
  DirectorScene3D,
  newSceneObject3D,
  POSE_PRESETS,
  type SceneObject3D,
} from '@/shared/contracts/director-scene-3d';

import { changeJoint, JOINT_CONTROLS } from './studio-scene-3d-joints';
import type { createScene3DRenderer } from './studio-scene-3d-renderer';

const NAMES = {
  character: '角色',
  box: '立方体',
  sphere: '球体',
  cylinder: '圆柱体',
  torus: '环状体',
  cone: '圆锥',
  pyramid: '棱锥',
  camera: '机位',
  model: '外部模型',
};
const button =
  'rounded-xl px-3 py-2 text-xs hover:bg-white/10 disabled:opacity-30';
const input = 'w-full rounded-lg bg-black/20 p-2 text-xs';
type Engine = ReturnType<typeof createScene3DRenderer>;
function NumberControl({
  label,
  value,
  min = -1000,
  max = 1000,
  step = 0.1,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (n: number) => void;
}) {
  const [draft, setDraft] = useState(String(Number(value.toFixed(3))));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setDraft(String(Number(value.toFixed(3))));
  }, [value, editing]);
  return (
    <label className="flex items-center justify-between gap-3 text-xs text-white/60">
      <span>{label}</span>
      <input
        aria-label={label}
        className={`${input} !w-20`}
        type="number"
        min={min}
        max={max}
        step={step}
        value={editing ? draft : Number(value.toFixed(3))}
        onFocus={() => {
          setDraft(String(Number(value.toFixed(3))));
          setEditing(true);
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = Number(e.target.value);
          if (
            e.target.value !== '' &&
            Number.isFinite(n) &&
            n >= min &&
            n <= max
          )
            onChange(n);
        }}
        onBlur={() => {
          const n = Number(draft);
          if (draft !== '' && Number.isFinite(n))
            onChange(Math.max(min, Math.min(max, n)));
          setEditing(false);
        }}
      />
    </label>
  );
}
function RangeControl({
  label,
  displayLabel,
  value,
  min = -180,
  max = 180,
  step = 0.1,
  onChange,
  onStart,
  onEnd,
}: {
  label: string;
  displayLabel?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (n: number) => void;
  onStart: () => void;
  onEnd: () => void;
}) {
  return (
    <div className="space-y-2">
      <div className="text-xs text-white/60">{displayLabel ?? label}</div>
      <div className="flex items-center gap-3">
        <input
          type="range"
          className="min-w-0 flex-1 accent-white"
          aria-label={`${label} 滑杆`}
          min={min}
          max={max}
          step={step}
          value={value}
          onPointerDown={onStart}
          onPointerUp={onEnd}
          onPointerCancel={onEnd}
          onBlur={onEnd}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="[&_span]:sr-only">
          <NumberControl
            label={label}
            value={value}
            min={min}
            max={max}
            step={step}
            onChange={onChange}
          />
        </span>
      </div>
    </div>
  );
}
export function StudioScene3D({
  initial,
  onChange,
  onClose,
  onCapture,
  onImport,
}: {
  initial?: DirectorScene3D;
  onChange: (scene: DirectorScene3D) => void;
  onClose: () => void;
  onCapture: (file: File) => Promise<void>;
  onImport: (file: File) => Promise<string>;
}) {
  const [scene, setScene] = useState(() => initial ?? defaultScene3D());
  const sceneRef = useRef(scene);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const [selected, setSelected] = useState<string | null>(null);
  const [category, setCategory] = useState<
    'objects' | 'character' | 'geometry' | 'camera' | 'upload'
  >('objects');
  const [poseTab, setPoseTab] = useState(false);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'director' | 'camera'>('director');
  const [cameraId, setCameraId] = useState(
    scene.objects.find((o) => o.kind === 'camera')?.id ?? null
  );
  const [mode, setMode] = useState<'translate' | 'rotate' | 'scale'>(
    'translate'
  );
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const engine = useRef<Engine | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const panoramaInput = useRef<HTMLInputElement>(null);
  const gesture = useRef<DirectorScene3D | null>(null);
  function beginGesture() {
    gesture.current = sceneRef.current;
  }
  function endGesture() {
    gesture.current = null;
  }
  async function importFiles(files: File[], panorama = false) {
    if (!files.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!panorama && sceneRef.current.objects.length >= 100)
        throw new Error('场景最多支持 100 个对象');
      const file = panorama
        ? files[0]
        : await (
            await import('./studio-scene-3d-import')
          ).prepareModelImport(files);
      if (
        panorama &&
        (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
          file.size > 25 * 1024 * 1024)
      )
        throw new Error('请选择 25 MB 以内的 PNG、JPEG 或 WebP 全景图');
      const url = await onImport(file);
      if (panorama) {
        commit({
          ...sceneRef.current,
          panorama: {
            url,
            name: file.name.slice(0, 120),
            rotation: 0,
            radius: 60,
          },
        });
        setSelected(null);
      } else {
        const model = {
          ...newSceneObject3D(
            'model',
            crypto.randomUUID(),
            files
              .find((f) => /\.(obj|fbx|gltf|glb)$/i.test(f.name))!
              .name.slice(0, 120)
          ),
          modelUrl: url,
        };
        commit({
          ...sceneRef.current,
          objects: [...sceneRef.current.objects, model],
        });
        setSelected(model.id);
      }
      setCategory('objects');
      setPoseTab(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : '导入失败，请重试');
    } finally {
      setBusy(false);
    }
  }
  const [history, setHistory] = useState<{
    past: DirectorScene3D[];
    future: DirectorScene3D[];
  }>({ past: [], future: [] });
  const historyRef = useRef(history);
  historyRef.current = history;
  function commit(next: DirectorScene3D) {
    const checked = DirectorScene3D.safeParse(next);
    if (!checked.success) {
      setError('场景参数超出支持范围');
      return;
    }
    if (JSON.stringify(next) === JSON.stringify(sceneRef.current)) return;
    const previous = sceneRef.current;
    if (!gesture.current || gesture.current === previous)
      setHistory((h) => ({
        past: [...h.past, previous].slice(-40),
        future: [],
      }));
    sceneRef.current = checked.data;
    setScene(checked.data);
    changeRef.current(checked.data);
    setError(null);
  }
  // Event handlers from the Three renderer always read the latest scene, including after undo.
  const commitRef = useRef(commit);
  commitRef.current = commit;
  function patch(id: string, values: Partial<SceneObject3D>) {
    commit({
      ...sceneRef.current,
      objects: sceneRef.current.objects.map((o) =>
        o.id === id ? { ...o, ...values } : o
      ),
    });
  }
  const patchRef = useRef(patch);
  patchRef.current = patch;
  function travel(direction: 'undo' | 'redo') {
    const h = historyRef.current;
    const list = direction === 'undo' ? h.past : h.future;
    const next = list.at(-1);
    if (!next) return;
    setHistory(
      direction === 'undo'
        ? { past: h.past.slice(0, -1), future: [...h.future, sceneRef.current] }
        : { past: [...h.past, sceneRef.current], future: h.future.slice(0, -1) }
    );
    sceneRef.current = next;
    setScene(next);
    changeRef.current(next);
  }
  const travelRef = useRef(travel);
  travelRef.current = travel;
  useEffect(() => {
    if (!host) return;
    let cancelled = false;
    let instance: Engine | undefined;
    import('./studio-scene-3d-renderer')
      .then(({ createScene3DRenderer }) => {
        if (cancelled) return;
        instance = createScene3DRenderer(
          host,
          setSelected,
          (id, p) => patchRef.current(id, p),
          setError
        );
        engine.current = instance;
        instance.update(sceneRef.current);
        setReady(true);
      })
      .catch(() =>
        setError(
          '无法启动 3D 视口，请检查浏览器是否支持 WebGL。场景数据仍保留。'
        )
      );
    return () => {
      cancelled = true;
      instance?.dispose();
      engine.current = null;
    };
  }, [host]);
  useEffect(() => {
    engine.current?.update(scene);
  }, [scene, ready]);
  useEffect(() => {
    engine.current?.select(selected);
  }, [selected, ready, scene]);
  useEffect(() => {
    engine.current?.mode(mode);
  }, [mode, ready]);
  useEffect(() => {
    engine.current?.view(view === 'camera', cameraId);
  }, [view, cameraId, ready, scene]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        (e.target as HTMLElement).closest(
          'input,textarea,select,[contenteditable="true"]'
        )
      )
        return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.stopPropagation();
        travelRef.current(e.shiftKey ? 'redo' : 'undo');
      } else if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        ['w', 's', 'a', 'd', 'q', 'e'].includes(e.key.toLowerCase())
      ) {
        e.preventDefault();
        engine.current?.move(e.key.toLowerCase());
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    if (!scene.objects.some((o) => o.kind === 'camera' && o.id === cameraId)) {
      const next = scene.objects.find((o) => o.kind === 'camera');
      setCameraId(next?.id ?? null);
      if (!next) setView('director');
    }
  }, [scene.objects, cameraId]);
  const item = scene.objects.find((o) => o.id === selected);
  function add(kind: SceneObject3D['kind']) {
    if (scene.objects.length >= 100) return;
    const id = crypto.randomUUID();
    const count = scene.objects.filter((o) => o.kind === kind).length + 1;
    const next = newSceneObject3D(
      kind,
      id,
      `${NAMES[kind]}${String(count).padStart(2, '0')}`
    );
    if (kind !== 'camera') next.position[0] = (count - 1) * 1.5;
    commit({ ...scene, objects: [...scene.objects, next] });
    setSelected(id);
    setCategory('objects');
    setPoseTab(false);
    if (kind === 'camera') setCameraId(id);
  }
  async function capture(download: boolean) {
    if (!engine.current) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await engine.current.snapshot(scene.aspect);
      const file = new File([blob], 'director-3d.png', { type: 'image/png' });
      if (download) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else await onCapture(file);
    } catch (e) {
      setError(e instanceof Error ? e.message : '截图保存失败');
    } finally {
      setBusy(false);
    }
  }
  function vectorField(
    field: 'position' | 'rotation' | 'scale' | 'target',
    title: string
  ) {
    if (!item) return null;
    const value = item[field] ?? [0, 1, 0];
    return (
      <section className="space-y-2">
        <h3 className="text-xs">{title}</h3>
        {(['X', 'Y', 'Z'] as const).map((axis, i) => (
          <NumberControl
            key={axis}
            label={`${title} ${axis}`}
            value={value[i]}
            min={field === 'scale' ? 0.05 : -1000}
            max={field === 'scale' ? 20 : 1000}
            onChange={(n) => {
              const vector = [...value] as [number, number, number];
              vector[i] = n;
              patch(item.id, { [field]: vector });
            }}
          />
        ))}
      </section>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="!fixed !top-0 !left-0 flex !h-dvh !w-screen !max-w-none !translate-x-0 !translate-y-0 gap-0 overflow-hidden rounded-none border-0 bg-[#181818] p-0 text-white"
        onPointerDownOutside={(e) => e.preventDefault()}
      >
        <input
          ref={importInput}
          type="file"
          multiple
          accept=".fbx,.obj,.glb,.gltf,.bin,.mtl,.png,.jpg,.jpeg,.webp"
          aria-label="选择模型及配套文件"
          className="hidden"
          onChange={(e) => {
            void importFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <input
          ref={(node) => {
            folderInput.current = node;
            node?.setAttribute('webkitdirectory', '');
          }}
          type="file"
          multiple
          aria-label="选择模型文件夹"
          className="hidden"
          onChange={(e) => {
            void importFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <input
          ref={panoramaInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label="选择全景图"
          className="hidden"
          onChange={(e) => {
            void importFiles(Array.from(e.target.files ?? []), true);
            e.target.value = '';
          }}
        />
        <DialogTitle className="sr-only">3D导演台</DialogTitle>
        <aside className="flex w-[min(320px,24vw)] shrink-0 flex-col border-r border-white/5">
          <header className="p-5 text-base">3D导演台</header>
          <div className="flex min-h-0 flex-1">
            <nav className="flex w-14 shrink-0 flex-col items-center gap-3 border-r border-white/10 py-3">
              {(
                [
                  ['objects', Box, '全部场景对象'],
                  ['character', UserRound, '添加角色'],
                  ['geometry', Box, '添加几何模型'],
                  ['camera', Camera, '添加机位'],
                  ['upload', Upload, '上传资源'],
                ] as const
              ).map(([key, Icon, title]) => (
                <button
                  key={key}
                  aria-label={title}
                  aria-pressed={category === key}
                  className={`${button} ${category === key ? 'bg-white/10' : ''}`}
                  onClick={() => setCategory(key)}
                >
                  <Icon size={18} />
                </button>
              ))}
            </nav>
            <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-4">
              {category === 'objects' ? (
                <>
                  <input
                    className={`${input} rounded-full`}
                    aria-label="搜索场景内容"
                    placeholder="搜索资源"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  {['character', 'geometry', 'camera'].map((group) => (
                    <section key={group}>
                      <h3 className="mb-2 text-[11px] text-white/40">
                        {group === 'character'
                          ? '角色'
                          : group === 'camera'
                            ? '摄像机'
                            : '几何模型'}
                      </h3>
                      {scene.objects
                        .filter(
                          (o) =>
                            (group === 'geometry'
                              ? !['character', 'camera'].includes(o.kind)
                              : o.kind === group) &&
                            o.name.toLowerCase().includes(search.toLowerCase())
                        )
                        .map((o) => (
                          <div
                            key={o.id}
                            className={`group flex items-center rounded-lg ${selected === o.id ? 'bg-white/10' : ''}`}
                          >
                            <button
                              className={`${button} min-w-0 flex-1 truncate text-left`}
                              onClick={() => {
                                setSelected(o.id);
                                setPoseTab(false);
                                if (o.kind === 'camera') setCameraId(o.id);
                              }}
                            >
                              {o.name}
                            </button>
                            <button
                              className="p-1 text-white/50 opacity-0 group-hover:opacity-100 focus:opacity-100"
                              aria-label={`${o.name} 可见性`}
                              onClick={() =>
                                patch(o.id, { visible: !o.visible })
                              }
                            >
                              {o.visible ? (
                                <Eye size={12} />
                              ) : (
                                <EyeOff size={12} />
                              )}
                            </button>
                            <button
                              className="p-1 text-white/50 opacity-0 group-hover:opacity-100 focus:opacity-100"
                              aria-label={`${o.name} 锁定`}
                              aria-pressed={o.locked}
                              onClick={() => patch(o.id, { locked: !o.locked })}
                            >
                              {o.locked ? (
                                <Lock size={12} />
                              ) : (
                                <Unlock size={12} />
                              )}
                            </button>
                            <button
                              aria-label={`删除 ${o.name}`}
                              className="p-1 text-white/50 opacity-0 group-hover:opacity-100 focus:opacity-100 disabled:opacity-20"
                              disabled={o.locked}
                              onClick={() => {
                                commit({
                                  ...scene,
                                  objects: scene.objects.filter(
                                    (n) => n.id !== o.id
                                  ),
                                });
                                if (selected === o.id) setSelected(null);
                              }}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ))}
                    </section>
                  ))}
                </>
              ) : category === 'upload' ? (
                <section className="space-y-3" aria-label="导入资源">
                  <h3 className="text-sm">上传资源</h3>
                  <button
                    className={`${button} flex w-full items-center gap-2 bg-white/5`}
                    disabled={busy}
                    onClick={() => panoramaInput.current?.click()}
                  >
                    <ImageIcon size={16} />
                    导入全景图
                  </button>
                  <button
                    className={`${button} flex w-full items-center gap-2 bg-white/5`}
                    disabled={busy}
                    onClick={() => importInput.current?.click()}
                  >
                    <Box size={16} />
                    导入模型
                  </button>
                  <p className="text-xs leading-5 text-white/40">
                    支持 FBX / OBJ / GLB / glTF，可同时选择配套资源
                  </p>
                  <button
                    className={`${button} flex w-full items-center gap-2 bg-white/5`}
                    disabled={busy}
                    onClick={() => folderInput.current?.click()}
                  >
                    <FolderOpen size={16} />
                    导入文件夹
                  </button>
                  <p className="text-xs leading-5 text-white/40">
                    glTF 含有贴图或 BIN 文件时，请导入整个文件夹。每次最多 25
                    MB。
                  </p>
                  {busy && (
                    <p role="status" className="text-xs">
                      正在导入资源…
                    </p>
                  )}
                </section>
              ) : (
                <>
                  <h3 className="text-sm">
                    {category === 'geometry'
                      ? '几何模型'
                      : category === 'camera'
                        ? '摄像机'
                        : '角色'}
                  </h3>
                  {(category === 'geometry'
                    ? ([
                        'box',
                        'sphere',
                        'cylinder',
                        'torus',
                        'cone',
                        'pyramid',
                      ] as const)
                    : ([
                        category === 'camera' ? 'camera' : 'character',
                      ] as const)
                  ).map((kind) => (
                    <button
                      className={`${button} block w-full border border-white/10 text-left`}
                      key={kind}
                      disabled={scene.objects.length >= 100}
                      onClick={() => add(kind)}
                    >
                      {NAMES[kind]} ＋
                    </button>
                  ))}
                </>
              )}
            </div>
          </div>
        </aside>
        <main className="relative min-w-0 flex-1 bg-[#2b303a]">
          <div
            className={view === 'camera' ? 'absolute' : 'absolute inset-0'}
            ref={setHost}
            style={
              view === 'camera'
                ? {
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    width: `min(100%, ${(100 * Number(scene.aspect.split(':')[0])) / Number(scene.aspect.split(':')[1])}dvh)`,
                    aspectRatio: scene.aspect.replace(':', '/'),
                  }
                : undefined
            }
          />
          <div className="absolute top-4 left-1/2 flex -translate-x-1/2 rounded-xl bg-[#181818]/90 p-1">
            {(['director', 'camera'] as const).map((v) => (
              <button
                key={v}
                className={`${button} ${view === v ? 'bg-white/10 text-white' : 'text-white/40'}`}
                disabled={
                  v === 'camera' &&
                  !scene.objects.some((o) => o.kind === 'camera')
                }
                onClick={() => setView(v)}
              >
                {v === 'director' ? '导演视角' : '机位视角'}
              </button>
            ))}
          </div>
          <div
            className="absolute top-5 right-5 h-20 w-20"
            aria-label="3D视口坐标切换按钮"
          >
            {([1, -1] as const).flatMap((sign) =>
              (['x', 'y', 'z'] as const).map((axis) => {
                const at = {
                  x: sign === 1 ? [62, 34] : [12, 34],
                  y: sign === 1 ? [37, 10] : [37, 59],
                  z: sign === 1 ? [37, 34] : [23, 47],
                }[axis];
                return (
                  <button
                    key={`${axis}${sign}`}
                    className="absolute flex size-3.5 items-center justify-center rounded-full text-[9px] text-white"
                    style={{
                      left: at[0],
                      top: at[1],
                      background:
                        axis === 'x'
                          ? '#bb685d'
                          : axis === 'y'
                            ? '#6aaf62'
                            : '#5f8dd3',
                      opacity: sign === 1 ? 1 : 0.65,
                    }}
                    aria-label={`切换到 ${axis.toUpperCase()} ${sign === 1 ? '正向' : '反向'}视图`}
                    onClick={() => {
                      setView('director');
                      engine.current?.axis(axis, sign);
                    }}
                  >
                    {sign === 1 ? axis.toUpperCase() : ''}
                  </button>
                );
              })
            )}
          </div>
          {error ? (
            <p
              role="alert"
              className="absolute top-20 right-4 left-4 rounded-xl bg-red-950/90 p-4 text-sm"
            >
              {error}
            </p>
          ) : null}
          <div className="absolute bottom-8 left-6 flex items-center gap-2 text-[10px] text-white/60">
            <span>Q W E / A S D 移动视角</span>
            <button
              className={button}
              aria-label="撤销"
              disabled={!history.past.length}
              onClick={() => travel('undo')}
            >
              <Undo2 size={16} />
            </button>
            <button
              className={button}
              aria-label="重做"
              disabled={!history.future.length}
              onClick={() => travel('redo')}
            >
              <Redo2 size={16} />
            </button>
          </div>
          <div className="absolute bottom-8 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-[#181818]/95 p-2 shadow-xl">
            {(
              [
                ['translate', Move, '移动'],
                ['rotate', Rotate3D, '旋转'],
                ['scale', Scaling, '缩放'],
              ] as const
            ).map(([key, Icon, title]) => (
              <button
                className={`${button} ${mode === key ? 'bg-white/10' : ''}`}
                aria-label={title}
                aria-pressed={mode === key}
                key={key}
                onClick={() => setMode(key)}
              >
                <Icon size={18} />
              </button>
            ))}
            <select
              aria-label="选择画幅比例"
              className="rounded-lg bg-[#222] p-2 text-xs"
              value={scene.aspect}
              onChange={(e) =>
                commit({
                  ...scene,
                  aspect: e.target.value as DirectorScene3D['aspect'],
                })
              }
            >
              {['16:9', '9:16', '1:1', '4:3', '3:4'].map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
            <button
              className={button}
              aria-label="当前视角截图"
              disabled={!ready || busy}
              onClick={() => void capture(false)}
            >
              <Camera size={18} />
            </button>
          </div>
        </main>
        <aside className="w-[min(320px,25vw)] shrink-0 overflow-y-auto p-5">
          <header className="sticky -top-5 z-10 -mx-5 -mt-5 mb-6 flex items-center justify-between bg-[#171717] p-5">
            <h2>{item ? NAMES[item.kind] : '3D场景'}</h2>
            <button
              aria-label="关闭3D导演台"
              className={button}
              disabled={busy}
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </header>
          <button
            className={`${button} mb-2 !py-1 text-white/40`}
            onClick={() => setSelected(null)}
          >
            场景设置
          </button>
          {item ? (
            <fieldset
              disabled={item.locked}
              className="space-y-5 disabled:opacity-50"
            >
              {item.kind === 'character' ? (
                <div className="flex gap-2">
                  {[false, true].map((v) => (
                    <button
                      key={String(v)}
                      className={`${button} ${poseTab === v ? 'bg-white/10' : ''}`}
                      onClick={() => setPoseTab(v)}
                    >
                      {v ? '姿势' : '属性'}
                    </button>
                  ))}
                </div>
              ) : null}
              {poseTab && item.kind === 'character' ? (
                <>
                  <h3 className="text-sm">姿势预设</h3>
                  <div className="grid grid-cols-4 gap-1">
                    {Object.keys(POSE_PRESETS).map((pose) => (
                      <button
                        key={pose}
                        className={`${button} !px-1 text-white/60 hover:text-white`}
                        onClick={() =>
                          patch(item.id, { pose: POSE_PRESETS[pose] })
                        }
                      >
                        {pose}
                      </button>
                    ))}
                  </div>
                  <h3 className="text-sm">姿势调节</h3>
                  {JOINT_CONTROLS.map(({ joint, name, controls }) => (
                    <section className="space-y-3" key={joint}>
                      <h4 className="text-xs text-white/50">{name}</h4>
                      {controls.map(([label, axis, sign]) => (
                        <RangeControl
                          key={label}
                          label={`${name} · ${label}`}
                          displayLabel={label}
                          value={(item.pose?.[joint]?.[axis] ?? 0) * sign}
                          min={label === '弯曲' ? 0 : -180}
                          max={180}
                          step={1}
                          onStart={beginGesture}
                          onEnd={endGesture}
                          onChange={(n) =>
                            patch(item.id, {
                              pose: changeJoint(
                                item.pose,
                                joint,
                                axis,
                                sign,
                                n
                              ),
                            })
                          }
                        />
                      ))}
                    </section>
                  ))}
                </>
              ) : (
                <>
                  <label className="block space-y-2 text-xs">
                    名称
                    <input
                      className={input}
                      aria-label="对象名称"
                      maxLength={120}
                      value={item.name}
                      onChange={(e) => {
                        if (e.target.value)
                          patch(item.id, { name: e.target.value });
                      }}
                    />
                  </label>
                  {vectorField('position', '位置')}
                  {item.kind !== 'camera' ? (
                    <>
                      {vectorField('rotation', '旋转')}
                      {vectorField('scale', '缩放')}
                      <RangeControl
                        label="统一缩放"
                        value={item.scale[0]}
                        min={0.05}
                        max={20}
                        step={0.05}
                        onStart={beginGesture}
                        onEnd={endGesture}
                        onChange={(n) => patch(item.id, { scale: [n, n, n] })}
                      />
                      {item.kind !== 'model' ? (
                        <label className="flex items-center justify-between text-xs">
                          颜色
                          <input
                            aria-label="对象颜色"
                            type="color"
                            value={item.color}
                            onChange={(e) =>
                              patch(item.id, { color: e.target.value })
                            }
                          />
                        </label>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <label className="block space-y-2 text-xs">
                        切换机位
                        <select
                          aria-label="切换机位"
                          className={input}
                          value={cameraId ?? ''}
                          onChange={(e) => {
                            setCameraId(e.target.value);
                            setSelected(e.target.value);
                          }}
                        >
                          {scene.objects
                            .filter((o) => o.kind === 'camera')
                            .map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      {vectorField('target', '注视坐标')}
                      <NumberControl
                        label="视野角度 (FOV)"
                        value={item.fov ?? 50}
                        min={10}
                        max={120}
                        step={1}
                        onChange={(fov) => patch(item.id, { fov })}
                      />
                      <button
                        className={`${button} w-full bg-white/10`}
                        onClick={() => {
                          setCameraId(item.id);
                          setView('camera');
                        }}
                      >
                        切换到当前机位
                      </button>
                    </>
                  )}
                </>
              )}
            </fieldset>
          ) : (
            <div className="space-y-7">
              <RangeControl
                onStart={beginGesture}
                onEnd={endGesture}
                label="场景缩放"
                value={scene.scale}
                min={0.1}
                max={10}
                onChange={(scale) => commit({ ...scene, scale })}
              />
              <section className="space-y-3">
                <h3 className="text-sm">全景背景</h3>
                <p className="text-xs text-white/50">
                  {scene.panorama?.name ?? '未连接全景图'}
                </p>
                <div className="flex gap-2">
                  <button
                    className={`${button} bg-white/5`}
                    disabled={busy}
                    onClick={() => panoramaInput.current?.click()}
                  >
                    {scene.panorama ? '替换全景图' : '导入全景图'}
                  </button>
                  {scene.panorama && (
                    <button
                      className={button}
                      onClick={() => commit({ ...scene, panorama: undefined })}
                    >
                      移除全景图
                    </button>
                  )}
                </div>
              </section>
              <label className="flex items-center justify-between text-xs">
                天空盒颜色
                <input
                  type="color"
                  aria-label="天空盒颜色"
                  value={scene.background}
                  onChange={(e) =>
                    commit({ ...scene, background: e.target.value })
                  }
                />
              </label>
              <section className="space-y-3">
                <h3 className="text-sm">全景球</h3>
                <fieldset
                  disabled={!scene.panorama}
                  className="space-y-3 disabled:opacity-40"
                >
                  <RangeControl
                    label="全景球水平旋转"
                    displayLabel="水平旋转"
                    min={-180}
                    max={180}
                    step={1}
                    value={scene.panorama?.rotation ?? 0}
                    onStart={beginGesture}
                    onEnd={endGesture}
                    onChange={(rotation) => {
                      if (scene.panorama)
                        commit({
                          ...scene,
                          panorama: { ...scene.panorama, rotation },
                        });
                    }}
                  />
                  <RangeControl
                    label="全景球半径"
                    displayLabel="球形半径"
                    min={5}
                    max={500}
                    step={1}
                    value={scene.panorama?.radius ?? 60}
                    onStart={beginGesture}
                    onEnd={endGesture}
                    onChange={(radius) => {
                      if (scene.panorama)
                        commit({
                          ...scene,
                          panorama: { ...scene.panorama, radius },
                        });
                    }}
                  />
                </fieldset>
              </section>
              <h3 className="text-sm">开关项</h3>
              <div className="flex flex-wrap gap-4">
                {(
                  [
                    ['labels', '标签'],
                    ['snap', '吸附'],
                    ['grid', '地面'],
                  ] as const
                ).map(([key, name]) => (
                  <label className="flex gap-2 text-xs" key={key}>
                    <input
                      type="checkbox"
                      aria-label={name}
                      checked={scene[key]}
                      onChange={(e) =>
                        commit({ ...scene, [key]: e.target.checked })
                      }
                    />
                    {name}
                  </label>
                ))}
              </div>
              <h3 className="text-sm">地面</h3>
              <RangeControl
                onStart={beginGesture}
                onEnd={endGesture}
                label="透明度"
                min={0}
                max={1}
                value={scene.groundOpacity}
                onChange={(groundOpacity) =>
                  commit({ ...scene, groundOpacity })
                }
              />
              <RangeControl
                onStart={beginGesture}
                onEnd={endGesture}
                label="高度"
                min={-10}
                max={10}
                value={scene.groundHeight}
                onChange={(groundHeight) => commit({ ...scene, groundHeight })}
              />
            </div>
          )}
          <footer className="mt-8 space-y-3 border-t border-white/10 pt-5">
            <button
              className={`${button} w-full bg-[#ed28b8] text-white`}
              disabled={!ready || busy}
              onClick={() => void capture(false)}
            >
              {busy ? '正在保存…' : '截图到画布'}
            </button>
            <button
              className={`${button} w-full border border-white/10`}
              disabled={!ready || busy}
              onClick={() => void capture(true)}
            >
              下载当前视角
            </button>
            <p className="text-[11px] leading-5 text-white/40">
              场景随项目保存。3D 编辑与截图不消耗积分。
            </p>
          </footer>
        </aside>
      </DialogContent>
    </Dialog>
  );
}
