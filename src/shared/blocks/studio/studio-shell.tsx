'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Connection, ReactFlowInstance } from '@xyflow/react';
import {
  ArrowLeft,
  AudioLines,
  Clapperboard,
  Download,
  Film,
  FolderOpen,
  Group,
  ImageIcon,
  LayoutGrid,
  Map as MapIcon,
  MessageCircle,
  Minus,
  MoreHorizontal,
  MousePointer2,
  Plus,
  Save,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Upload,
  Video,
  Workflow,
  X,
} from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { BrandMark } from '@/shared/blocks/common/brand-mark';
import { CreativeEntityVersionEditor } from '@/shared/blocks/creative-entity/creative-entity-version-editor';
import { DirectorConfirmSettingsDialog } from '@/shared/blocks/director/director-confirm-settings-dialog';
import type { DirectorConsoleToolbar } from '@/shared/blocks/director/director-console-frame';
import { DirectorShotSpecEditor } from '@/shared/blocks/director/director-shot-spec-editor';
import { useDirectorStudioT } from '@/shared/blocks/director/director-studio-i18n';
import { DirectorAspectMenu } from '@/shared/blocks/director/director-topbar-aspect-menu';
import { ImportAudioPopover } from '@/shared/blocks/director/import-audio-popover';
import {
  ImportMediaDialog,
  type ImportMediaItem,
} from '@/shared/blocks/director/import-media-dialog';
import { useDirectorStoryResources } from '@/shared/blocks/director/use-director-resources';
import { useStudioCopy } from '@/shared/blocks/studio/studio-copy';
import { useAppContext } from '@/shared/contexts/app';
import { DIRECTOR_RESOURCE_IMPORT_MAX } from '@/shared/contracts/director';
import type { CanvasNode } from '@/shared/contracts/director-canvas';
import { directorDefaultModel } from '@/shared/contracts/director-model-policy';
import { defaultScene3D } from '@/shared/contracts/director-scene-3d';

import { StudioAssetForm } from './studio-asset-form';
import { StudioAssets } from './studio-assets';
import { StudioBindingDialog } from './studio-binding-dialog';
import {
  PipelineFreeTools,
  PipelineSettings,
  usePipelinePreferences,
} from './studio-canvas-tools';
import {
  StudioPipelineCanvas,
  type PipelineShotEditorWiring,
} from './studio-pipeline-canvas';
import { clearStudioRequestKey, studioRequestKey } from './studio-request-key';
import { StudioScene3D } from './studio-scene-3d';
import { sceneCapturePosition } from './studio-scene-3d-placement';
import { StudioSketchDialog } from './studio-sketch-dialog';
import { StudioTimelineHistoryControls } from './studio-timeline-history-controls';
import {
  EMPTY_STUDIO_CATALOG,
  studioNodeContent,
  type StudioCatalog,
  type StudioProjection,
  type StudioView,
} from './studio-types';
import { studioInputUrls, uploadStudioFile } from './studio-upload';
import { StudioWorkflow } from './studio-workflow';
import { canvasRequest, useStudioCanvas } from './use-studio-canvas';

const toolbarActionClass =
  'flex size-8 shrink-0 items-center justify-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-30';
const actionClass =
  'flex h-8 items-center justify-center gap-2 rounded-lg px-2 text-xs text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-30';

export function StudioShell({
  storyId,
  title,
  titleSlot,
  backHref,
  view,
  onViewChange,
  toolbar,
  chatBody,
  chatHeader,
  chatFooter,
  production,
  productionActive,
  children,
  projection,
  catalog = EMPTY_STUDIO_CATALOG,
  onShotAction,
  onOpenShot,
  onReference,
  onReload,
  shotEditor,
  onOpenScript,
}: {
  storyId: string;
  title: string;
  titleSlot?: ReactNode;
  backHref: string;
  view: StudioView;
  onViewChange: (view: StudioView) => void;
  toolbar: DirectorConsoleToolbar;
  chatBody: ReactNode;
  chatHeader?: ReactNode;
  chatFooter: ReactNode;
  production: ReactNode;
  productionActive: boolean;
  children: ReactNode;
  projection: Omit<StudioProjection, 'resources'>;
  catalog?: StudioCatalog;
  onShotAction: (action: 'starting-frame' | 'recreate', shotId: string) => void;
  onOpenShot: (shotId: string) => void;
  onReference: (node: CanvasNode, text: string, url?: string | null) => void;
  onReload: () => void;
  shotEditor?: PipelineShotEditorWiring;
  /** 「我的剧本」卡的「查看 →」:打开剧本全文;不给则回落到 Storyboard 视图。 */
  onOpenScript?: () => void;
}) {
  const copy = useStudioCopy();
  const { user, credits } = useAppContext();
  const [confirmSettingsOpen, setConfirmSettingsOpen] = useState(false);
  const tStudio = useDirectorStudioT();
  const canvas = useStudioCanvas(storyId, Boolean(user));
  const resources = useDirectorStoryResources(
    storyId,
    ['image', 'video', 'audio'],
    Boolean(user)
  );
  const source = useMemo(
    () => ({ ...projection, resources: resources.resources }),
    [projection, resources.resources]
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  /* 从入口建项目进来(`?mode=chat`,如一键成片)时群聊面板默认展开 ——*/
  const [assistant, setAssistant] = useState(false);
  const [assistantCollapsed, setAssistantCollapsed] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('mode') === 'chat') {
      setAssistant(true);
    }
  }, []);
  const [assistantWidth, setAssistantWidth] = useState(400);
  const [detailWidth, setDetailWidth] = useState(484);
  const [menu, setMenu] = useState(false);
  const [freeMode, setFreeMode] = useState<'select' | 'hand'>('select');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [scene3DOpen, setScene3DOpen] = useState(false);
  const [sketchOpen, setSketchOpen] = useState(false);
  const [preferences, setPreferences] = usePipelinePreferences();
  const [productionOpen, setProductionOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [audioImportOpen, setAudioImportOpen] = useState(false);
  const audioAnchor = useRef<HTMLDivElement | null>(null);
  const [minimap, setMinimap] = useState(false);
  const [hideEdges, setHideEdges] = useState(false);
  const [snap, setSnap] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [binding, setBinding] = useState<Connection | null>(null);
  const [specShotId, setSpecShotId] = useState<string | null>(null);
  const [referencedId, setReferencedId] = useState<string | null>(null);
  const [versionEntityId, setVersionEntityId] = useState<string | null>(null);
  const flowRef = useRef<ReactFlowInstance | null>(null);
  const selected = canvas.document?.nodes.find(
    (node) => node.id === selectedId
  );
  const selectedContent = selected ? studioNodeContent(selected, source) : null;
  const shotScene = projection.board?.scenes.find((scene) =>
    scene.shots.some((shot) => shot.id === specShotId)
  );
  const specShot = shotScene?.shots.find((shot) => shot.id === specShotId);
  const versionEntity = projection.entities.find(
    (entity) => entity.id === versionEntityId
  );
  const executions =
    canvas.snapshot?.executions.filter((item) => item.nodeId === selectedId) ??
    [];
  const states = useMemo(
    () =>
      new Map(
        canvas.snapshot?.executions
          .slice()
          .reverse()
          .map((item) => [item.nodeId, item.state]) ?? []
      ),
    [canvas.snapshot]
  );
  const studioView = view === 'workflow' || view === 'assets';

  useEffect(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem('lqwart:studio:panels:v2') || 'null'
      );
      if (saved?.assistant >= 300)
        setAssistantWidth(Math.min(window.innerWidth - 300, saved.assistant));
      if (saved?.detail >= 300)
        setDetailWidth(Math.min(window.innerWidth - 300, saved.detail));
    } catch {
      /* Use the measured reference defaults when storage is unavailable. */
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(
        'lqwart:studio:panels:v2',
        JSON.stringify({ assistant: assistantWidth, detail: detailWidth })
      );
    } catch {
      /* Optional preference only. */
    }
  }, [assistantWidth, detailWidth]);
  useEffect(() => {
    const covered = Array.from(
      document.querySelectorAll<HTMLElement>('[data-console-covered]')
    );
    covered.forEach((element) => {
      element.inert = true;
    });
    return () =>
      covered.forEach((element) => {
        element.inert = false;
      });
  }, []);
  useEffect(() => {
    const open = () => {
      void canvas.reload();
    };
    window.addEventListener('director:board-invalidated', open);
    return () => window.removeEventListener('director:board-invalidated', open);
  }, [canvas.reload]);

  const select = (id: string | null) => {
    setSelectedId(id);
    if (id) {
      setSelectedIds([id]);
      setLibraryOpen(false);
    }
    if (id && assistant && view !== 'pipeline') setAssistantWidth(400);
  };
  const resize = (
    event: React.PointerEvent,
    setter: (width: number) => void,
    initial: number,
    direction = 1
  ) => {
    const start = event.clientX;
    const move = (next: PointerEvent) =>
      setter(
        Math.max(
          300,
          Math.min(
            window.innerWidth - 300,
            initial + direction * (next.clientX - start)
          )
        )
      );
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end, { once: true });
  };
  const addNode = (kind: 'text' | 'script' | 'image' | 'video' | 'audio') => {
    const id = crypto.randomUUID();
    const position = flowRef.current?.screenToFlowPosition({
      x: window.innerWidth / 2 - 130,
      y: window.innerHeight / 2 - 100,
    }) ?? { x: 100, y: 100 };
    const base = { id, position, inputRevision: 0 };
    const node: CanvasNode =
      kind === 'text' || kind === 'script'
        ? {
            ...base,
            type: 'text',
            data: {
              title: copy(kind === 'script' ? 'Script' : 'Text'),
              text: '',
              format: kind === 'script' ? 'script' : 'note',
            },
          }
        : {
            ...base,
            type: 'asset',
            ref: null,
            data: {
              mediaKind: kind,
              title: copy(kind[0].toUpperCase() + kind.slice(1)),
            },
          };
    canvas.update((doc) => ({
      ...doc,
      nodes: [...doc.nodes, node],
      ...(view === 'pipeline'
        ? {
            pipeline: {
              ...doc.pipeline,
              positions: doc.pipeline?.positions ?? {},
              visibleNodeIds: [...(doc.pipeline?.visibleNodeIds ?? []), id],
            },
          }
        : {}),
    }));
    if (view === 'pipeline' && preferences.focusNew)
      requestAnimationFrame(
        () =>
          void flowRef.current?.setCenter(position.x + 130, position.y + 110, {
            zoom: 0.9,
            duration: 200,
          })
      );
    select(id);
    setMenu(false);
  };
  const openScene3D = () => {
    if (!canvas.document?.pipeline?.scene3d) {
      const position = flowRef.current?.screenToFlowPosition({
        x: window.innerWidth / 2,
        y: window.innerHeight / 2,
      }) ?? { x: 800, y: 500 };
      canvas.update((doc) => ({
        ...doc,
        pipeline: {
          ...doc.pipeline,
          positions: { ...doc.pipeline?.positions, 'scene3d-tool': position },
          visibleNodeIds: doc.pipeline?.visibleNodeIds ?? [],
          scene3d: defaultScene3D(),
        },
      }));
    }
    setScene3DOpen(true);
  };
  const addTimelineNode = () => {
    const existing = canvas.document?.nodes.find(
      (node) => node.type === 'timeline'
    );
    const id = existing?.id ?? crypto.randomUUID();
    if (!existing)
      canvas.update((doc) => ({
        ...doc,
        nodes: [
          ...doc.nodes,
          {
            id,
            type: 'timeline',
            ref: { storyId },
            inputRevision: 0,
            position: flowRef.current?.screenToFlowPosition({
              x: window.innerWidth / 2,
              y: window.innerHeight / 2,
            }) ?? { x: 100, y: 100 },
          },
        ],
      }));
    onViewChange('workflow');
    select(id);
    setMenu(false);
  };
  const importAssets = async (
    items: Pick<ImportMediaItem, 'assetId' | 'url'>[]
  ) => {
    await canvas.save();
    await canvasRequest(`/api/director/stories/${storyId}/resources`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'import',
        assetIds: items.map((item) => item.assetId),
      }),
    });
    await resources.reload();
    if (!(await canvas.reload())) throw new Error('Could not load workspace.');
    const pool = await canvasRequest<{ items: StudioProjection['resources'] }>(
      `/api/director/stories/${storyId}/resources`
    );
    const imported = pool.items.filter((item) =>
      items.some((entry) => entry.url === item.url)
    );
    let lastId: string | null = null;
    canvas.update((doc) => ({
      ...doc,
      nodes: [
        ...doc.nodes,
        ...imported
          .filter(
            (item) =>
              !doc.nodes.some(
                (node) =>
                  node.type === 'asset' && node.ref?.resourceId === item.id
              )
          )
          .map((item, index): CanvasNode => {
            const id = crypto.randomUUID();
            lastId = id;
            return {
              id,
              type: 'asset',
              ref: { resourceId: item.id },
              inputRevision: 0,
              position: { x: 100 + index * 300, y: 100 },
              data: { mediaKind: item.kind, title: item.title ?? undefined },
            };
          }),
      ],
    }));
    await canvas.save();
    if (lastId) {
      const importedIds = imported.map((item) => item.id);
      if (view === 'pipeline')
        canvas.update((doc) => ({
          ...doc,
          pipeline: {
            ...doc.pipeline,
            positions: doc.pipeline?.positions ?? {},
            visibleNodeIds: [
              ...new Set([
                ...(doc.pipeline?.visibleNodeIds ?? []),
                ...doc.nodes
                  .filter(
                    (node) =>
                      node.type === 'asset' &&
                      node.ref &&
                      importedIds.includes(node.ref.resourceId)
                  )
                  .map((node) => node.id),
              ]),
            ],
          },
        }));
      select(lastId);
    }
    setImportOpen(false);
    setAudioImportOpen(false);
  };
  const addToTimeline = async (
    nodeId: string,
    track: 'video' | 'bgm' | 'vo'
  ) => {
    const slot = `${nodeId}:${track}`;
    const key = studioRequestKey(storyId, `timeline:${slot}`);
    const ok = await canvas.command({
      action: 'add-to-timeline',
      expectedRevision: canvas.snapshot!.revision,
      requestKey: key,
      sourceNodeId: nodeId,
      track,
      startMs: 0,
    });
    if (ok) {
      clearStudioRequestKey(storyId, `timeline:${slot}`);
      onReload();
    }
  };
  const connect = (connection: Connection) => {
    setNotice(null);
    const from = canvas.document?.nodes.find(
      (node) => node.id === connection.source
    );
    const to = canvas.document?.nodes.find(
      (node) => node.id === connection.target
    );
    if (!from || !to) return;
    if (to.type === 'shot') {
      if (
        from.type === 'entity' &&
        ['character', 'location', 'prop'].includes(
          connection.targetHandle || ''
        )
      ) {
        setBinding(connection);
        return;
      }
      setSpecShotId(to.ref.shotId);
      setNotice(
        'Choose the source version in Continuity and save the shot specification.'
      );
      return;
    }
    if (to.type === 'timeline') {
      const track =
        connection.targetHandle === 'timeline-bgm'
          ? 'bgm'
          : connection.targetHandle === 'timeline-vo'
            ? 'vo'
            : 'video';
      void addToTimeline(from.id, track);
      return;
    }
    if (
      to.type !== 'asset' ||
      !connection.sourceHandle ||
      !connection.targetHandle
    ) {
      setNotice(
        'Connect a supported media or text output to a generation input.'
      );
      return;
    }
    canvas.update((doc) => ({
      ...doc,
      edges: [
        ...doc.edges,
        {
          id: crypto.randomUUID(),
          source: from.id,
          target: to.id,
          sourceHandle: connection.sourceHandle as 'text',
          targetHandle: connection.targetHandle as 'prompt',
          mode: 'input',
        },
      ],
    }));
  };
  const groupSelection = () => {
    const grouped =
      canvas.document?.nodes.filter(
        (node) => selectedIds.includes(node.id) && node.groupId
      ) ?? [];
    if (grouped.length) {
      canvas.update((doc) => ({
        ...doc,
        nodes: doc.nodes.map((node) => {
          if (!selectedIds.includes(node.id) || !node.groupId) return node;
          const group = doc.groups.find((item) => item.id === node.groupId);
          return {
            ...node,
            groupId: undefined,
            position: {
              x: node.position.x + (group?.position.x ?? 0),
              y: node.position.y + (group?.position.y ?? 0),
            },
          };
        }),
        groups: doc.groups.filter((group) =>
          doc.nodes.some(
            (node) =>
              node.groupId === group.id && !selectedIds.includes(node.id)
          )
        ),
      }));
      return;
    }
    if (!canvas.document || selectedIds.length < 2) return;
    const chosen = canvas.document.nodes.filter(
      (node) => selectedIds.includes(node.id) && !node.groupId
    );
    if (chosen.length < 2) {
      setNotice('Select at least two ungrouped nodes.');
      return;
    }
    const x = Math.min(...chosen.map((node) => node.position.x)) - 24;
    const y = Math.min(...chosen.map((node) => node.position.y)) - 48;
    const id = crypto.randomUUID();
    canvas.update((doc) => ({
      ...doc,
      groups: [
        ...doc.groups,
        {
          id,
          title: copy('Group'),
          position: { x, y },
          width: Math.max(...chosen.map((node) => node.position.x)) - x + 284,
          height: Math.max(...chosen.map((node) => node.position.y)) - y + 260,
        },
      ],
      nodes: doc.nodes.map((node) =>
        chosen.some((item) => item.id === node.id)
          ? {
              ...node,
              groupId: id,
              position: { x: node.position.x - x, y: node.position.y - y },
            }
          : node
      ),
    }));
  };
  const removeSelected = () => {
    canvas.update((doc) => ({
      ...doc,
      nodes: doc.nodes.filter((node) => !selectedIds.includes(node.id)),
      edges: doc.edges.filter(
        (edge) =>
          !selectedIds.includes(edge.source) &&
          !selectedIds.includes(edge.target)
      ),
    }));
    select(null);
    setSelectedIds([]);
  };
  const arrange = () =>
    canvas.update((doc) => ({
      ...doc,
      groups: [],
      nodes: doc.nodes.map((node, index) => ({
        ...node,
        groupId: undefined,
        position: {
          x: 60 + (index % 4) * 320,
          y: 70 + Math.floor(index / 4) * 290,
        },
      })),
    }));

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col overflow-hidden text-white ${view === 'pipeline' ? 'bg-black' : 'bg-[#131313]'}`}
      data-testid="studio-workspace"
      ref={audioAnchor}
    >
      {view === 'pipeline' ? (
        <>
          <header
            className="absolute top-5 left-5 z-30 flex h-[52px] max-w-[calc(100vw-40px)] items-center gap-3 rounded-full border border-white/15 bg-[#101010]/95 px-5 shadow-lg"
            style={{ width: assistantWidth }}
          >
            <Link
              href={backHref}
              aria-label={tStudio('editor.backProjects')}
              className="shrink-0 text-[#ee28b8]"
            >
              <BrandMark size={28} />
            </Link>
            <span className="h-6 w-px bg-white/10" />
            <div className="min-w-0 flex-1 truncate text-base font-semibold">
              {titleSlot ?? title}
            </div>
            <details className="relative">
              <summary
                aria-label={tStudio('chat.more')}
                className="flex size-7 cursor-pointer list-none items-center justify-center rounded-full text-white/70 hover:bg-white/10 [&::-webkit-details-marker]:hidden"
              >
                <MoreHorizontal size={18} />
              </summary>
              <div className="absolute top-10 right-0 flex w-44 flex-col gap-1 rounded-2xl border border-white/10 bg-[#202020] p-2 shadow-xl">
                <button
                  className={actionClass}
                  onClick={() => onViewChange('workflow')}
                >
                  <Workflow size={16} />
                  {copy('Workflow')}
                </button>
                <button
                  className={actionClass}
                  onClick={() => onViewChange('assets')}
                >
                  <FolderOpen size={16} />
                  {copy('Assets')}
                </button>
                <button
                  className={actionClass}
                  onClick={() => onViewChange('scene')}
                >
                  <Clapperboard size={16} />
                  {copy('Storyboard')}
                </button>
                <button
                  className={actionClass}
                  onClick={() => onViewChange('timeline')}
                >
                  <Film size={16} />
                  {tStudio('canvas.openEditor')}
                </button>
                <button
                  className={actionClass}
                  onClick={() => setProductionOpen(!productionOpen)}
                >
                  <Sparkles size={16} />
                  {tStudio('editor.production')}
                </button>
                <button className={actionClass} onClick={toolbar.onPreview}>
                  {tStudio('editor.preview')}
                </button>
              </div>
            </details>
          </header>
          <div className="absolute top-5 right-5 z-30 flex items-center gap-2">
            {toolbar.exportSlot}
            {credits ? (
              <span className="rounded-full border border-white/10 bg-[#171717] px-3 py-2 text-xs">
                ◇ {credits.availableCredits.toLocaleString()}
              </span>
            ) : null}
          </div>
        </>
      ) : view === 'timeline' ? (
        <header
          className="absolute top-2.5 right-2.5 z-40 flex h-7 items-center gap-2"
          style={{
            left: assistant
              ? `calc(min(${assistantWidth}px, 70vw) + 30px)`
              : 10,
          }}
        >
          {!assistant && (
            <button
              className={actionClass}
              aria-label={tStudio('editorAssistant.open')}
              onClick={() => setAssistant(true)}
            >
              <MessageCircle size={16} />
            </button>
          )}
          <StudioTimelineHistoryControls
            toolbar={toolbar}
            locked={productionActive}
          />
          <button
            className={actionClass}
            onClick={() => setProductionOpen(!productionOpen)}
          >
            {tStudio('editor.production')}
          </button>
          <div className="flex-1" />
          <div className="max-w-40 truncate rounded-lg bg-white/5 px-3 py-1 text-xs">
            {titleSlot ?? title}
          </div>
          <span className="flex items-center gap-1 rounded-lg bg-white/5 px-2 text-xs text-white/60">
            {tStudio('editor.ratio')}
            <DirectorAspectMenu
              value={toolbar.aspectLabel}
              onChange={toolbar.onAspectChange}
            />
          </span>
          {toolbar.exportSlot}
          <button
            className={actionClass}
            aria-label={tStudio('editor.close')}
            onClick={() => onViewChange('pipeline')}
          >
            <X size={16} />
          </button>
        </header>
      ) : (
        <header className="relative z-40 flex h-12 shrink-0 items-center gap-2 border-b border-white/5 px-2">
          <Link
            href={backHref}
            aria-label={tStudio('editor.backProjects')}
            className={actionClass}
          >
            <ArrowLeft size={16} />
          </Link>
          <div className="w-[106px] min-w-0 shrink-0 truncate text-sm font-medium">
            {titleSlot ?? title}
          </div>
          <span className="mx-1 h-4 w-px bg-white/10" />
          <select
            aria-label={tStudio('editor.workspaceView')}
            value={view}
            onChange={(event) => {
              onViewChange(event.target.value as StudioView);
            }}
            className="h-8 w-[96px] shrink-0 rounded-lg bg-[#232323] px-2 text-xs"
          >
            <option value="pipeline">{tStudio('editor.canvas')}</option>
            <option value="workflow">{tStudio('editor.workflow')}</option>
            <option value="assets">{tStudio('editor.assets')}</option>
            <option value="scene">{tStudio('editor.storyboard')}</option>
            <option value="shot">{tStudio('editor.shot')}</option>
            <option value="timeline">{tStudio('editor.timeline')}</option>
          </select>
          <button
            className={actionClass}
            onClick={() => onViewChange('workflow')}
            aria-label={tStudio('editor.workflow')}
            aria-pressed={view === 'workflow'}
          >
            <Workflow size={17} />
          </button>
          <button
            className={actionClass}
            onClick={() => onViewChange('scene')}
            aria-label={tStudio('editor.storyboard')}
            aria-pressed={view === 'scene'}
          >
            <Clapperboard size={17} />
          </button>
          <div className="flex-1" />
          {canvas.dirty ? (
            <span className="hidden text-[11px] text-white/40 sm:inline">
              {canvas.busy
                ? tStudio('editor.saving')
                : tStudio('editor.unsaved')}
            </span>
          ) : null}
          <button
            className={actionClass}
            onClick={() => void canvas.save().catch(() => undefined)}
            disabled={!canvas.dirty || canvas.busy || canvas.conflict}
            aria-label={tStudio('editor.saveWorkspace')}
          >
            <Save size={15} />
          </button>
          <button
            className={actionClass}
            onClick={() => setProductionOpen(!productionOpen)}
          >
            <Sparkles size={15} />
            <span>
              {tStudio('editor.production')}
              {productionActive ? ' •' : ''}
            </span>
          </button>
          <button className={actionClass} onClick={toolbar.onPreview}>
            {tStudio('editor.preview')}
          </button>
          {toolbar.exportSlot}
          {credits ? (
            <span className="px-2 text-xs text-[#d5f9a5]">
              ◇ {credits.availableCredits.toLocaleString()}
            </span>
          ) : null}
        </header>
      )}
      {canvas.error || notice ? (
        <div
          role="alert"
          className="flex shrink-0 items-center gap-3 border-b border-amber-300/20 bg-amber-500/10 px-4 py-2 text-xs text-amber-100"
        >
          <span className="flex-1">{copy(notice || canvas.error)}</span>
          {canvas.conflict ? (
            <>
              <button
                onClick={() => {
                  const blob = new Blob(
                    [JSON.stringify(canvas.document, null, 2)],
                    { type: 'application/json' }
                  );
                  const url = URL.createObjectURL(blob);
                  const anchor = document.createElement('a');
                  anchor.href = url;
                  anchor.download = `${title}-canvas-draft.json`;
                  anchor.click();
                  URL.revokeObjectURL(url);
                }}
              >
                {copy('Download local draft')}
              </button>
              <button onClick={() => void canvas.reload(true)}>
                {copy('Reload server version')}
              </button>
            </>
          ) : (
            <button
              onClick={() => {
                setNotice(null);
                void canvas.reload();
              }}
            >
              {copy('Retry')}
            </button>
          )}
        </div>
      ) : null}
      <div
        className={`relative flex min-h-0 flex-1 overflow-hidden ${view === 'timeline' ? 'gap-2 p-2.5' : ''}`}
      >
        {assistant ? (
          <>
            <aside
              hidden={view === 'pipeline' && assistantCollapsed}
              className={
                view === 'pipeline'
                  ? `${assistantCollapsed ? 'hidden' : 'flex'} absolute top-[92px] bottom-5 left-5 z-20 min-h-0 flex-col overflow-hidden rounded-[24px] border border-white/20 bg-[#101010]/95 shadow-xl`
                  : view === 'timeline'
                    ? 'flex min-h-0 shrink-0 flex-col overflow-hidden rounded-[24px] border border-white/20 bg-[#101010]'
                    : 'flex min-h-0 shrink-0 flex-col border-r border-white/10 bg-[#171717]'
              }
              style={{
                width: assistantWidth,
                maxWidth: view === 'pipeline' ? 'calc(100vw - 40px)' : '70vw',
              }}
            >
              <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-4 text-sm font-medium">
                {chatHeader ?? (
                  <span className="rounded-full bg-white/10 px-3 py-1 text-xs">
                    {tStudio('chat.agent')}
                  </span>
                )}
                <span className="flex shrink-0 items-center gap-3">
                  <button
                    aria-label={tStudio('confirmSettings.open')}
                    title={tStudio('confirmSettings.open')}
                    onClick={() => setConfirmSettingsOpen(true)}
                    className="text-white/70 hover:text-white"
                  >
                    <SlidersHorizontal size={16} />
                  </button>
                  <button
                    aria-label={tStudio(
                      view === 'timeline'
                        ? 'editorAssistant.close'
                        : 'chat.close'
                    )}
                    onClick={() => setAssistant(false)}
                  >
                    <X size={16} />
                  </button>
                </span>
              </header>
              <DirectorConfirmSettingsDialog
                storyId={storyId}
                open={confirmSettingsOpen}
                onOpenChange={setConfirmSettingsOpen}
              />
              <div
                className={`min-h-0 flex-1 space-y-6 overflow-y-auto py-4 ${view === 'pipeline' ? 'px-6' : 'px-3'}`}
              >
                {referencedId ? (
                  <button
                    className="rounded-lg bg-white/5 px-3 py-2 text-xs text-white/60"
                    onClick={() => {
                      onViewChange('assets');
                      select(referencedId);
                    }}
                  >
                    {copy('Locate referenced object')}
                  </button>
                ) : null}
                {chatBody}
              </div>
              <div
                className={
                  view === 'pipeline' || view === 'timeline'
                    ? 'shrink-0'
                    : 'shrink-0 px-3 pb-3'
                }
              >
                {chatFooter}
              </div>
            </aside>
            {view === 'pipeline' && assistantCollapsed ? (
              <button
                type="button"
                onClick={() => setAssistantCollapsed(false)}
                className="absolute bottom-5 left-5 z-20 flex h-[108px] w-[280px] flex-col items-start justify-center gap-3 rounded-[24px] border border-white/20 bg-[#101010]/95 px-5 text-left shadow-xl"
              >
                <span className="rounded-full bg-white/10 px-3 py-1 text-xs">
                  {tStudio('chat.agent')}
                </span>
                <span className="text-sm text-white/50">
                  {tStudio('shotEditor.agentPlaceholder')}
                </span>
              </button>
            ) : null}
            {view !== 'pipeline' ? (
              <div
                role="separator"
                aria-label={copy('Resize Director')}
                aria-orientation="vertical"
                tabIndex={0}
                onPointerDown={(event) =>
                  resize(event, setAssistantWidth, assistantWidth)
                }
                onKeyDown={(event) => {
                  if (event.key === 'ArrowLeft')
                    setAssistantWidth(Math.max(300, assistantWidth - 20));
                  if (event.key === 'ArrowRight')
                    setAssistantWidth(assistantWidth + 20);
                }}
                className="z-10 -mx-[2px] w-1 shrink-0 cursor-col-resize hover:bg-white/20"
              />
            ) : null}
          </>
        ) : null}
        <main
          className={`relative min-w-0 flex-1 ${view === 'timeline' ? 'pt-9' : ''}`}
        >
          {view === 'pipeline' ? (
            <StudioPipelineCanvas
              free={
                canvas.document
                  ? {
                      document: canvas.document,
                      disabled: canvas.conflict || canvas.busy,
                      source,
                      onChange: canvas.update,
                      onSelect: select,
                      selectedId,
                      mode: freeMode,
                      onMode: setFreeMode,
                      preferences,
                      onShortcut: (action) => {
                        if (canvas.busy || canvas.conflict) return;
                        if (
                          ['image', 'video', 'audio', 'text'].includes(action)
                        )
                          addNode(
                            action as 'image' | 'video' | 'audio' | 'text'
                          );
                        if (action === 'undo' || action === 'redo')
                          canvas.travel(action);
                        if (action === 'draw') setSketchOpen(true);
                        if (action === 'scene3d') openScene3D();
                      },
                      flowRef,
                      tools: (
                        <PipelineFreeTools
                          mode={freeMode}
                          onMode={setFreeMode}
                          onAdd={addNode}
                          onUpload={() => setImportOpen(true)}
                          libraryOpen={libraryOpen}
                          onLibrary={() => {
                            select(null);
                            setLibraryOpen(!libraryOpen);
                          }}
                          on3D={openScene3D}
                          onEditor={() => {
                            setAssistant(true);
                            onViewChange('timeline');
                          }}
                          onDraw={() => setSketchOpen(true)}
                          preferences={preferences}
                          onPreferences={setPreferences}
                          disabled={canvas.busy || canvas.conflict}
                        />
                      ),
                      controls: (
                        <PipelineSettings
                          preferences={preferences}
                          onPreferences={setPreferences}
                          onDraw={() => setSketchOpen(true)}
                          disabled={canvas.busy || canvas.conflict}
                        />
                      ),
                    }
                  : undefined
              }
              storyId={storyId}
              board={projection.board}
              entities={projection.entities}
              onOpenScript={onOpenScript ?? (() => onViewChange('scene'))}
              onOpenEditor={() => {
                setAssistant(true);
                onViewChange('timeline');
              }}
              onOpenShot={onOpenShot}
              onReload={onReload}
              shotEditor={shotEditor}
              chatInset={
                assistant && !assistantCollapsed ? assistantWidth + 40 : 0
              }
              onEditorOpenChange={setAssistantCollapsed}
            />
          ) : !studioView ? (
            children
          ) : !canvas.document ? (
            <div className="flex h-full items-center justify-center text-sm text-white/50">
              {canvas.error
                ? copy('Workspace unavailable')
                : copy('Loading workspace…')}
            </div>
          ) : view === 'assets' ? (
            <StudioAssets
              nodes={canvas.document.nodes}
              source={source}
              selectedId={selectedId}
              onSelect={select}
              compact={Boolean(selected)}
            />
          ) : (
            <StudioWorkflow
              document={canvas.document}
              source={source}
              selectedId={selectedId}
              selectedIds={selectedIds}
              states={states}
              inputs={canvas.snapshot?.inputs ?? {}}
              onSelect={select}
              onSelection={setSelectedIds}
              onChange={canvas.update}
              onConnect={connect}
              minimap={minimap}
              hideEdges={hideEdges}
              snap={snap}
              flowRef={flowRef}
            />
          )}
          {view === 'pipeline' && libraryOpen && canvas.document ? (
            <aside
              className="absolute top-20 right-20 bottom-20 z-20 w-[360px] overflow-hidden rounded-2xl border border-white/15 shadow-2xl"
              aria-label={tStudio('freeCanvas.library')}
            >
              <button
                className="absolute top-3 right-3 z-10 text-white/60"
                aria-label={tStudio('freeCanvas.closeLibrary')}
                onClick={() => setLibraryOpen(false)}
              >
                <X size={16} />
              </button>
              <StudioAssets
                nodes={canvas.document.nodes}
                source={source}
                selectedId={selectedId}
                compact={false}
                onSelect={(id) => {
                  const position = flowRef.current?.screenToFlowPosition({
                    x: window.innerWidth / 2,
                    y: window.innerHeight / 2,
                  }) ?? { x: 100, y: 100 };
                  canvas.update((doc) => ({
                    ...doc,
                    pipeline: {
                      ...doc.pipeline,
                      positions: {
                        ...doc.pipeline?.positions,
                        [id]: doc.pipeline?.positions[id] ?? position,
                      },
                      visibleNodeIds: [
                        ...new Set([
                          ...(doc.pipeline?.visibleNodeIds ?? []),
                          id,
                        ]),
                      ],
                    },
                  }));
                  select(id);
                }}
              />
            </aside>
          ) : null}
          {studioView ? (
            <>
              <div className="absolute bottom-5 left-4 z-10 flex h-7 items-center gap-1 rounded-lg bg-[#1c1c1c]/90 px-1">
                <button
                  className={actionClass}
                  onClick={() =>
                    onViewChange(view === 'assets' ? 'workflow' : 'assets')
                  }
                >
                  <FolderOpen size={15} />
                  {view === 'assets' ? copy('Workflow') : copy('Assets')}
                </button>
                {view === 'workflow' ? (
                  <>
                    <button
                      className={actionClass}
                      onClick={arrange}
                      title={copy('Arrange nodes')}
                    >
                      <LayoutGrid size={15} />
                    </button>
                    <button
                      className={actionClass}
                      onClick={() => setMinimap(!minimap)}
                      title={copy('Toggle minimap')}
                      aria-pressed={minimap}
                    >
                      <MapIcon size={15} />
                    </button>
                    <button
                      className={actionClass}
                      onClick={() => setHideEdges(!hideEdges)}
                      title={copy('Toggle connections')}
                      aria-pressed={!hideEdges}
                    >
                      <Workflow size={15} />
                    </button>
                    <button
                      className={actionClass}
                      onClick={() => setSnap(!snap)}
                      title={copy('Snap to grid')}
                      aria-pressed={snap}
                    >
                      <Settings2 size={15} />
                    </button>
                    <button
                      className={actionClass}
                      onClick={() =>
                        void flowRef.current?.fitView({ padding: 0.15 })
                      }
                      title={copy('Fit canvas')}
                    >
                      <Search size={15} />
                    </button>
                  </>
                ) : null}
              </div>
              <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3">
                <div className="flex h-[50px] w-[300px] items-center justify-center gap-2 rounded-2xl border border-white/10 bg-[#232323] px-3 shadow-xl">
                  <button
                    className={toolbarActionClass}
                    title={copy('Select nodes')}
                    onClick={() => setMenu(false)}
                  >
                    <MousePointer2 size={18} />
                  </button>
                  <button
                    className={toolbarActionClass}
                    aria-label={copy('Add node')}
                    aria-expanded={menu}
                    onClick={() => setMenu(!menu)}
                  >
                    <Plus size={20} />
                  </button>
                  <button
                    className={toolbarActionClass}
                    title={
                      canvas.document?.nodes.some(
                        (node) => selectedIds.includes(node.id) && node.groupId
                      )
                        ? copy('Ungroup selected nodes')
                        : copy('Group selected nodes')
                    }
                    disabled={
                      selectedIds.length < 2 &&
                      !canvas.document?.nodes.some(
                        (node) => selectedIds.includes(node.id) && node.groupId
                      )
                    }
                    onClick={groupSelection}
                  >
                    <Group size={18} />
                  </button>
                  <button
                    className={toolbarActionClass}
                    title={copy('Import media')}
                    onClick={() => setImportOpen(true)}
                  >
                    <Upload size={18} />
                  </button>
                  <button
                    className={toolbarActionClass}
                    title={copy('Remove selected nodes')}
                    disabled={!selectedIds.length}
                    onClick={removeSelected}
                  >
                    <Trash2 size={17} />
                  </button>
                  <button
                    className={toolbarActionClass}
                    title={copy('Zoom out')}
                    onClick={() => void flowRef.current?.zoomOut()}
                  >
                    <Minus size={18} />
                  </button>
                  <button
                    className={toolbarActionClass}
                    title={copy('Zoom in')}
                    onClick={() => void flowRef.current?.zoomIn()}
                  >
                    <Plus size={18} />
                  </button>
                </div>
                <button
                  aria-label={copy('Toggle Director')}
                  aria-pressed={assistant}
                  className="flex size-12 items-center justify-center rounded-full border border-white/20 bg-[#232323] shadow-lg"
                  onClick={() => {
                    setAssistant(!assistant);
                    setAssistantWidth(selected ? 471 : 551);
                  }}
                >
                  <Sparkles size={22} />
                </button>
              </div>
              {menu ? (
                <div className="absolute bottom-[76px] left-1/2 z-30 w-[220px] -translate-x-1/2 rounded-2xl border border-white/10 bg-[#232323] p-2 shadow-2xl">
                  <p className="px-3 py-2 text-xs text-white/35">
                    {copy('Add node')}
                  </p>
                  {(
                    [
                      [Type, 'Text', () => addNode('text')],
                      [ImageIcon, 'Image', () => addNode('image')],
                      [Video, 'Video', () => addNode('video')],
                      [Film, 'Timeline', addTimelineNode],
                      [
                        Sparkles,
                        'Director',
                        () => {
                          setAssistant(true);
                          setMenu(false);
                        },
                      ],
                      [AudioLines, 'Audio', () => addNode('audio')],
                      [Type, 'Script', () => addNode('script')],
                      [
                        AudioLines,
                        'Import audio',
                        () => {
                          setAudioImportOpen(true);
                          setMenu(false);
                        },
                      ],
                      [
                        FolderOpen,
                        'Asset library',
                        () => {
                          onViewChange('assets');
                          setMenu(false);
                        },
                      ],
                      [
                        Upload,
                        'Upload & history',
                        () => {
                          setImportOpen(true);
                          setMenu(false);
                        },
                      ],
                    ] as const
                  ).map(([Icon, label, action]) => (
                    <button
                      key={copy(label)}
                      className="flex h-9 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-white/10"
                      onClick={action}
                    >
                      <Icon size={16} />
                      {copy(label)}
                    </button>
                  ))}
                </div>
              ) : null}
            </>
          ) : null}
        </main>
        {selected && (studioView || view === 'pipeline') ? (
          <>
            <div
              role="separator"
              aria-label={copy('Resize asset detail')}
              hidden={view === 'pipeline'}
              aria-orientation="vertical"
              tabIndex={0}
              onPointerDown={(event) =>
                resize(event, setDetailWidth, detailWidth, -1)
              }
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft') setDetailWidth(detailWidth + 20);
                if (event.key === 'ArrowRight')
                  setDetailWidth(Math.max(300, detailWidth - 20));
              }}
              className="z-10 w-1 shrink-0 cursor-col-resize bg-white/10"
            />
            <aside
              className={
                view === 'pipeline'
                  ? 'absolute top-20 right-20 bottom-20 z-30 flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#1c1c1c] shadow-2xl'
                  : 'flex min-h-0 shrink-0 flex-col overflow-hidden border-l border-white/10 bg-[#1c1c1c]'
              }
              style={{ width: detailWidth, maxWidth: '60vw' }}
              data-testid="studio-asset-detail"
            >
              <header className="flex h-12 shrink-0 items-center gap-2 border-b border-white/10 px-3">
                <h2 className="min-w-0 flex-1 truncate text-sm font-medium">
                  {selectedContent?.title}
                </h2>
                <button
                  className={actionClass}
                  aria-label={copy('Reference in Director')}
                  onClick={() => {
                    setAssistant(true);
                    setAssistantWidth(471);
                    setReferencedId(selected.id);
                    onReference(
                      selected,
                      selectedContent?.text || selectedContent?.title || '',
                      selectedContent?.url
                    );
                  }}
                >
                  <MessageCircle size={16} />
                </button>
                {selectedContent?.url ? (
                  <a
                    href={selectedContent.url}
                    download
                    target="_blank"
                    rel="noreferrer"
                    className={actionClass}
                    aria-label={copy('Download asset')}
                  >
                    <Download size={16} />
                  </a>
                ) : null}
                <button
                  className={actionClass}
                  onClick={() => select(null)}
                  aria-label={copy('Close asset detail')}
                >
                  <X size={17} />
                </button>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {selectedContent?.url ? (
                  selectedContent.kind === 'video' ? (
                    <video
                      controls
                      src={selectedContent.url}
                      className="aspect-video w-full bg-black"
                    />
                  ) : selectedContent.kind === 'audio' ? (
                    <audio
                      controls
                      src={selectedContent.url}
                      className="my-8 w-full"
                    />
                  ) : (
                    <img
                      src={selectedContent.url}
                      alt={selectedContent.title}
                      className="max-h-[320px] w-full object-contain"
                    />
                  )
                ) : null}
                {selected.type === 'text' ? (
                  <div className="space-y-3 p-4">
                    <input
                      aria-label={copy('Text node title')}
                      className="w-full rounded bg-white/5 p-2 text-sm"
                      value={selected.data.title}
                      onChange={(event) =>
                        canvas.update((doc) => ({
                          ...doc,
                          nodes: doc.nodes.map((node) =>
                            node.id === selected.id && node.type === 'text'
                              ? {
                                  ...node,
                                  data: {
                                    ...node.data,
                                    title: event.target.value,
                                  },
                                }
                              : node
                          ),
                        }))
                      }
                    />
                    <textarea
                      aria-label={copy('Text node content')}
                      placeholder={
                        selected.data.format === 'script'
                          ? copy('Write your script…')
                          : copy('Write a note or generation prompt…')
                      }
                      className="min-h-[340px] w-full resize-y rounded bg-white/5 p-3 text-sm leading-6"
                      value={selected.data.text}
                      onChange={(event) =>
                        canvas.update((doc) => ({
                          ...doc,
                          nodes: doc.nodes.map((node) =>
                            node.id === selected.id && node.type === 'text'
                              ? {
                                  ...node,
                                  data: {
                                    ...node.data,
                                    text: event.target.value,
                                  },
                                }
                              : node
                          ),
                        }))
                      }
                    />
                    <button
                      className={actionClass}
                      onClick={() => {
                        setAssistant(true);
                        setReferencedId(selected.id);
                        onReference(selected, selected.data.text);
                      }}
                    >
                      {copy('Discuss with Director')}
                    </button>
                  </div>
                ) : null}
                {selected.type === 'entity' ? (
                  <div className="space-y-3 p-4">
                    <p className="text-sm leading-6 text-white/60">
                      {selectedContent?.text}
                    </p>
                    <button
                      className="rounded-lg bg-white/10 px-4 py-2 text-sm"
                      onClick={() => setVersionEntityId(selected.ref.entityId)}
                    >
                      {copy('Identity & appearance versions')}
                    </button>
                  </div>
                ) : null}
                {selected.type === 'shot' ? (
                  <div className="flex flex-wrap gap-2 p-4">
                    <button
                      className={actionClass}
                      onClick={() => setSpecShotId(selected.ref.shotId)}
                    >
                      {tStudio('editor.productionSpec')}
                    </button>
                    <button
                      className={actionClass}
                      onClick={() => {
                        setAssistant(true);
                        onShotAction('starting-frame', selected.ref.shotId);
                      }}
                    >
                      {copy('Create starting frame')}
                    </button>
                    <button
                      className={actionClass}
                      onClick={() => {
                        setAssistant(true);
                        onShotAction('recreate', selected.ref.shotId);
                      }}
                    >
                      {copy('Generate video')}
                    </button>
                    <button
                      className={actionClass}
                      onClick={() => onOpenShot(selected.ref.shotId)}
                    >
                      {copy('Versions & shot editor')}
                    </button>
                  </div>
                ) : null}
                {selected.type === 'timeline' ? (
                  <button
                    className="m-4 rounded-lg bg-white/10 px-4 py-2 text-sm"
                    onClick={() => onViewChange('timeline')}
                  >
                    {copy('Open timeline editor')}
                  </button>
                ) : null}
                {selected.type === 'asset' ? (
                  <>
                    {canvas.document?.edges.some(
                      (edge) =>
                        edge.mode === 'input' && edge.target === selected.id
                    ) ? (
                      <div className="space-y-2 border-b border-white/10 p-3">
                        <h3 className="text-xs text-white/50">
                          {copy('Connected inputs')}
                        </h3>
                        {canvas.document.edges
                          .filter(
                            (edge) =>
                              edge.mode === 'input' &&
                              edge.target === selected.id
                          )
                          .map((edge) => (
                            <div
                              key={edge.id}
                              className="flex items-center justify-between text-xs"
                            >
                              <button onClick={() => select(edge.source)}>
                                {edge.targetHandle} ·{' '}
                                {
                                  studioNodeContent(
                                    canvas.document!.nodes.find(
                                      (node) => node.id === edge.source
                                    )!,
                                    source
                                  ).title
                                }
                              </button>
                              <button
                                aria-label={`Disconnect ${edge.targetHandle}`}
                                onClick={() =>
                                  canvas.update((doc) => ({
                                    ...doc,
                                    edges: doc.edges.filter(
                                      (item) => item.id !== edge.id
                                    ),
                                  }))
                                }
                              >
                                <X size={14} />
                              </button>
                            </div>
                          ))}
                      </div>
                    ) : null}
                    {canvas.snapshot?.inputs[selected.id]?.error ? (
                      <p className="p-3 text-xs text-amber-200">
                        {canvas.snapshot.inputs[selected.id].error}
                      </p>
                    ) : null}
                    {selectedContent?.url &&
                    selected.data.mediaKind !== 'image' ? (
                      <div className="flex gap-2 p-3">
                        {(selected.data.mediaKind === 'video'
                          ? ['video']
                          : ['bgm', 'vo']
                        ).map((track) => (
                          <button
                            key={track}
                            className={actionClass}
                            onClick={() =>
                              void addToTimeline(
                                selected.id,
                                track as 'video' | 'bgm' | 'vo'
                              )
                            }
                          >
                            {copy('Add to')}{' '}
                            {track === 'bgm'
                              ? 'music'
                              : track === 'vo'
                                ? 'voice'
                                : 'video'}{' '}
                            {copy('track')}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    <StudioAssetForm
                      key={
                        selected.id +
                        JSON.stringify(
                          canvas.snapshot?.document.edges
                            .filter(
                              (edge) =>
                                edge.mode === 'input' &&
                                edge.target === selected.id
                            )
                            .map((edge) => [
                              edge.id,
                              canvas.snapshot?.document.nodes.find(
                                (node) => node.id === edge.source
                              )?.inputRevision,
                            ])
                        )
                      }
                      node={selected}
                      initialInput={
                        canvas.snapshot?.inputs[selected.id]?.values
                      }
                      onDraftChange={(form) =>
                        canvas.update((doc) => ({
                          ...doc,
                          nodes: doc.nodes.map((node) =>
                            node.id === selected.id && node.type === 'asset'
                              ? { ...node, data: { ...node.data, form } }
                              : node
                          ),
                        }))
                      }
                      catalog={catalog}
                      error={canvas.error}
                      disabled={productionActive}
                      onClose={() => select(null)}
                      onUploadFile={(file) => uploadStudioFile(storyId, file)}
                      onSubmit={async (values, meta) => {
                        const urls = studioInputUrls(values).filter(
                          (url) =>
                            !resources.resources.some(
                              (resource) => resource.url === url
                            ) &&
                            !projection.entities.some((entity) =>
                              entity.refs.includes(url)
                            )
                        );
                        if (
                          urls.length &&
                          !(await canvas.command({
                            action: 'import-input-assets',
                            urls,
                          }))
                        )
                          return false;
                        return Boolean(
                          await canvas.execute(selected.id, {
                            formId: meta.formId,
                            values,
                          })
                        );
                      }}
                    />
                    <section className="border-t border-white/10 p-4">
                      <h3 className="mb-3 text-sm font-medium">
                        {copy('Generation history')}
                      </h3>
                      {executions.length === 0 ? (
                        <p className="text-xs text-white/40">
                          {copy('Generated candidates will appear here.')}
                        </p>
                      ) : (
                        executions.map((execution) => (
                          <div
                            key={execution.id}
                            className="mb-3 rounded-lg bg-white/5 p-3"
                          >
                            <p className="mb-2 text-xs text-white/55">
                              {copy('Input ')}
                              {execution.inputRevision} · {execution.state}
                            </p>
                            {execution.error ? (
                              <p className="text-xs text-red-300">
                                {execution.error}
                              </p>
                            ) : null}
                            {execution.resourceIds.map((id) => {
                              const resource = resources.resources.find(
                                (item) => item.id === id
                              );
                              return (
                                <div key={id} className="mb-2 space-y-2">
                                  {resource?.url ? (
                                    resource.kind === 'image' ? (
                                      <img
                                        src={resource.url}
                                        alt="Generated candidate"
                                        className="max-h-48 w-full rounded object-contain"
                                      />
                                    ) : resource.kind === 'video' ? (
                                      <video
                                        controls
                                        src={resource.url}
                                        className="w-full rounded"
                                      />
                                    ) : (
                                      <audio
                                        controls
                                        src={resource.url}
                                        className="w-full"
                                      />
                                    )
                                  ) : (
                                    <p className="text-xs text-white/40">
                                      {copy('Loading result…')}
                                    </p>
                                  )}
                                  <button
                                    className={actionClass}
                                    disabled={
                                      selected.ref?.resourceId === id ||
                                      canvas.busy
                                    }
                                    onClick={() =>
                                      void canvas.command({
                                        action: 'select-candidate',
                                        expectedRevision:
                                          canvas.snapshot!.revision,
                                        nodeId: selected.id,
                                        resourceId: id,
                                      })
                                    }
                                  >
                                    {selected.ref?.resourceId === id
                                      ? 'Selected'
                                      : copy('Use candidate')}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        ))
                      )}
                    </section>
                  </>
                ) : null}
              </div>
            </aside>
          </>
        ) : null}
        <div
          className={
            productionOpen
              ? 'absolute top-3 right-3 bottom-3 z-40 w-[min(500px,calc(100%-24px))] overflow-y-auto rounded-3xl border border-white/15 bg-[#171717] p-4 shadow-2xl'
              : 'hidden'
          }
          aria-hidden={!productionOpen}
        >
          <header className="mb-4 flex items-center justify-between text-sm font-medium">
            {tStudio('editor.production')}
            <button
              onClick={() => setProductionOpen(false)}
              aria-label={copy('Close production')}
            >
              <X size={18} />
            </button>
          </header>
          {production}
        </div>
      </div>
      {scene3DOpen && canvas.document ? (
        <StudioScene3D
          initial={canvas.document.pipeline?.scene3d}
          onClose={() => setScene3DOpen(false)}
          onChange={(scene3d) =>
            canvas.update((doc) => ({
              ...doc,
              pipeline: {
                ...doc.pipeline,
                positions: doc.pipeline?.positions ?? {},
                visibleNodeIds: doc.pipeline?.visibleNodeIds ?? [],
                scene3d,
              },
            }))
          }
          onImport={async (file) => {
            const form = new FormData();
            form.append('file', file);
            const result = await canvasRequest<{ url: string }>(
              `/api/director/stories/${storyId}/scene-assets`,
              { method: 'POST', body: form }
            );
            return result.url;
          }}
          onCapture={async (file) => {
            await canvas.save();
            const url = await uploadStudioFile(storyId, file);
            await resources.reload();
            if (!(await canvas.reload()))
              throw new Error('无法加载画布，请重试。');
            const pool = await canvasRequest<{
              items: StudioProjection['resources'];
            }>(`/api/director/stories/${storyId}/resources`);
            const resource = pool.items.find((item) => item.url === url);
            if (!resource)
              throw new Error('截图已上传，但尚未出现在素材库中，请刷新。');
            const id = crypto.randomUUID();
            const fallback = flowRef.current?.screenToFlowPosition({
              x: window.innerWidth / 2,
              y: window.innerHeight / 2,
            }) ?? { x: 100, y: 100 };
            canvas.update((doc) => {
              const position = sceneCapturePosition(doc, fallback);
              return {
                ...doc,
                nodes: [
                  ...doc.nodes,
                  {
                    id,
                    type: 'asset',
                    ref: { resourceId: resource.id },
                    inputRevision: 0,
                    position,
                    data: { mediaKind: 'image', title: '3D 机位截图' },
                  },
                ],
                pipeline: {
                  ...doc.pipeline,
                  positions: doc.pipeline?.positions ?? {},
                  visibleNodeIds: [...(doc.pipeline?.visibleNodeIds ?? []), id],
                },
              };
            });
            await canvas.save();
            setScene3DOpen(false);
            select(id);
          }}
        />
      ) : null}
      {sketchOpen && canvas.document ? (
        <StudioSketchDialog
          initial={canvas.document.pipeline?.sketch}
          entities={projection.entities}
          onClose={() => setSketchOpen(false)}
          onChange={(sketch) =>
            canvas.update((doc) => ({
              ...doc,
              pipeline: {
                ...doc.pipeline,
                positions: doc.pipeline?.positions ?? {},
                visibleNodeIds: doc.pipeline?.visibleNodeIds ?? [],
                sketch,
              },
            }))
          }
          onPrepare={async (file, prompt, references, aspect) => {
            await canvas.save();
            const url = await uploadStudioFile(storyId, file);
            await resources.reload();
            // Importing a new owned resource reconciles the saved canvas revision.
            if (!(await canvas.reload()))
              throw new Error('Could not load workspace.');
            const model = directorDefaultModel(catalog.images, 'image');
            if (!model) throw new Error('model unavailable');
            const id = crypto.randomUUID();
            const position = flowRef.current?.screenToFlowPosition({
              x: window.innerWidth / 2,
              y: window.innerHeight / 2,
            }) ?? { x: 100, y: 100 };
            canvas.update((doc) => ({
              ...doc,
              nodes: [
                ...doc.nodes,
                {
                  id,
                  type: 'asset',
                  ref: null,
                  inputRevision: 0,
                  position,
                  data: {
                    mediaKind: 'image',
                    title: tStudio('sketch.title'),
                    form: {
                      formId: `create-image:${model.slug}`,
                      values: {
                        prompt,
                        canonicalModelId: model.slug,
                        imageUrls: [url, ...references],
                        aspectRatio: aspect,
                      },
                    },
                  },
                },
              ],
              pipeline: {
                ...doc.pipeline,
                positions: doc.pipeline?.positions ?? {},
                visibleNodeIds: [...(doc.pipeline?.visibleNodeIds ?? []), id],
              },
            }));
            await canvas.save();
            setSketchOpen(false);
            select(id);
          }}
        />
      ) : null}
      {importOpen ? (
        <ImportMediaDialog
          open
          onClose={() => setImportOpen(false)}
          onSelect={importAssets}
          defaultMediaType="image"
        />
      ) : null}
      <ImportAudioPopover
        open={audioImportOpen}
        onClose={() => setAudioImportOpen(false)}
        onConfirm={importAssets}
        anchorRef={audioAnchor}
        max={DIRECTOR_RESOURCE_IMPORT_MAX}
      />
      {binding && canvas.document ? (
        <StudioBindingDialog
          connection={binding}
          nodes={canvas.document.nodes}
          source={source}
          canvas={canvas}
          onClose={() => setBinding(null)}
          onEditSpec={setSpecShotId}
        />
      ) : null}
      {specShot && shotScene ? (
        <DirectorShotSpecEditor
          shot={specShot}
          sceneShots={shotScene.shots}
          entities={projection.entities}
          aspectRatio={projection.board?.story.aspectRatio}
          onClose={() => setSpecShotId(null)}
          onSaved={() => {
            onReload();
            void canvas.reload();
          }}
        />
      ) : null}
      {versionEntity ? (
        <CreativeEntityVersionEditor
          entity={versionEntity}
          onClose={() => setVersionEntityId(null)}
          onSaved={() => {
            onReload();
            void canvas.reload();
          }}
        />
      ) : null}
    </div>
  );
}
