'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  ArrowUpRight,
  Circle,
  Eraser,
  Hand,
  Pencil,
  PencilOff,
  Redo2,
  Square,
  Type,
  Undo2,
  type LucideIcon,
} from 'lucide-react';

import type {
  App,
  Group,
  Image as LeaferImage,
  ImageEvent,
  IUI,
  Line as LeaferLine,
  PointerEvent as LeaferPointerEvent,
  Rect as LeaferRect,
  Text as LeaferText,
} from 'leafer-editor';

import { corsSafeUrl } from './asset-url';
import type { EditMode } from './data';

type LeaferKit = typeof import('leafer-editor');

/** 模块级缓存:leafer 只加载一次,StrictMode 双挂载/换图重挂都复用。 */
let leaferKitPromise: Promise<LeaferKit> | null = null;
const loadLeafer = () => (leaferKitPromise ??= import('leafer-editor'));

type Point = { x: number; y: number };

type Tool = 'move' | 'select' | 'text' | 'arrow' | 'rect' | 'brush' | 'erase';

export type EditCanvasHandle = {
  /** 源图 + 当前模式绘制层合成 PNG;无绘制或源图跨域受限时返回 null。 */
  exportComposite: () => Promise<Blob | null>;
  /** mask 层单独导出黑白 PNG(黑底白迹)。提交链未接:等 provider 支持 mask。 */
  exportMask: () => Promise<Blob | null>;
  zoomIn: () => void;
  zoomOut: () => void;
  fitToCanvas: () => void;
};

/** 笔画粗细 5 档(实测 Size 弹层 5 个圆点递增),单位是屏幕像素观感。 */
const SIZE_LEVELS = [4, 8, 12, 18, 26];
const DEFAULT_SIZE_INDEX = 2;

/** Area Edit 遮罩涂抹的固定色 —— 实测为高饱和红、半透明。 */
const AREA_MASK_COLOR = 'rgba(248, 58, 54, 0.55)';

/** Annotate 颜色九宫格(实测 3×3:红橙黄绿蓝紫品红黑白,红为默认)。 */
const ANNOTATE_COLORS = [
  '#ff3b30',
  '#ff9500',
  '#ffcc00',
  '#2ce65e',
  '#38b6ff',
  '#a855f7',
  '#ff2ddf',
  '#000000',
  '#ffffff',
];

/** 文字标注的字号,跟 Size 档位走(笔画粗细 → 近似字号),屏幕像素观感。 */
const TEXT_SIZES = [14, 18, 24, 32, 42];

/**
 * zoom fit 时图片距视口的留白:[上下, 左右]。左右 62 = 面板内距 16 + 工具条
 * 46:两条竖排工具条**贴面板内缘固定**(不跟图片走),图片让开它们的宽度。
 */
const FIT_PADDING: [number, number] = [16, 62];

const RAIL_INSET = 16;

type ToolSpec = {
  tool: Tool | 'undo' | 'redo' | 'size' | 'color';
  label: string;
  icon?: LucideIcon;
  gapAfter?: boolean;
};

const AREA_RAIL: ToolSpec[] = [
  { tool: 'move', label: 'Move' },
  { tool: 'brush', label: 'Brush' },
  { tool: 'erase', label: 'Remove', gapAfter: true },
  { tool: 'size', label: 'Size', gapAfter: true },
  { tool: 'undo', label: 'Undo' },
  { tool: 'redo', label: 'Redo' },
];

const ANNOTATE_RAIL: ToolSpec[] = [
  { tool: 'move', label: 'Move' },
  { tool: 'select', label: 'Select' },
  { tool: 'text', label: 'Text' },
  { tool: 'arrow', label: 'Arrow' },
  { tool: 'rect', label: 'Rectangle' },
  { tool: 'brush', label: 'Brush' },
  { tool: 'erase', label: 'Eraser', gapAfter: true },
  { tool: 'color', label: 'Color' },
  { tool: 'size', label: 'Size', gapAfter: true },
  { tool: 'undo', label: 'Undo' },
  { tool: 'redo', label: 'Redo' },
];

const TOOL_ICONS: Record<Tool, LucideIcon> = {
  move: Hand,
  select: Circle,
  text: Type,
  arrow: ArrowUpRight,
  rect: Square,
  brush: Pencil,
  erase: Eraser,
};

/**
 * 撤销栈按「元素增删」记账:leafer 元素 remove 后实例仍在,undo/redo 只是
 * 在层里进出。清栈时孤儿元素(不在画布上的)统一 destroy 防泄漏。
 */
type HistoryOp = { kind: 'add' | 'remove'; els: IUI[]; layer: Group };

type DrawingDraft =
  | { kind: 'stroke'; el: LeaferLine; points: number[] }
  | { kind: 'rect'; el: LeaferRect; origin: Point }
  // Arrow extends Line,points 语义相同,统一按 Line 操作。
  | { kind: 'arrow'; el: LeaferLine; origin: Point };

export const EditCanvas = forwardRef<
  EditCanvasHandle,
  {
    src: string;
    mode: EditMode;
    /** 绘制对象数变化时上抛 —— Annotate 的 Generate 门槛靠它。 */
    onDrawingChange?: (count: number) => void;
    /** 画布动作条(视图工具),由父级构造,锚定在图片右缘外侧。 */
    actionRail?: ReactNode;
  }
>(function EditCanvas({ src, mode, onDrawingChange, actionRail }, ref) {
  const viewRef = useRef<HTMLDivElement>(null);

  const kitRef = useRef<LeaferKit | null>(null);
  const appRef = useRef<App | null>(null);
  const stageRef = useRef<Group | null>(null);
  const maskLayerRef = useRef<Group | null>(null);
  const annoLayerRef = useRef<Group | null>(null);
  const imageRef = useRef<LeaferImage | null>(null);

  const undoRef = useRef<HistoryOp[]>([]);
  const redoRef = useRef<HistoryOp[]>([]);
  const drawingRef = useRef<DrawingDraft | null>(null);
  const viewDragRef = useRef<{ sx: number; sy: number; tx: number; ty: number } | null>(null);
  const pendingTextRef = useRef<LeaferText | null>(null);

  const drawable = mode === 'area' || mode === 'annotate';

  const [ready, setReady] = useState(false);
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);
  const [loadError, setLoadError] = useState(false);
  // 默认工具:Area 进入即 Brush 高亮,Annotate 进入即 Arrow 高亮。
  const [tool, setTool] = useState<Tool>(mode === 'area' ? 'brush' : 'arrow');
  const [sizeIdx, setSizeIdx] = useState(DEFAULT_SIZE_INDEX);
  const [color, setColor] = useState(ANNOTATE_COLORS[0]);
  const [popover, setPopover] = useState<'size' | 'color' | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);

  /** 事件处理器只绑一次,经这里读每次渲染的最新值。 */
  const liveRef = useRef({
    mode,
    tool,
    sizeIdx,
    color,
    drawable,
    loadError,
    imgSize,
    onDrawingChange,
  });
  liveRef.current = { mode, tool, sizeIdx, color, drawable, loadError, imgSize, onDrawingChange };

  const viewScale = useCallback(() => {
    const scale = appRef.current?.tree.scaleX;
    return typeof scale === 'number' && scale > 0 ? scale : 1;
  }, []);

  const fitView = useCallback(() => {
    const app = appRef.current;
    const img = imageRef.current;
    if (!app || !img || !liveRef.current.imgSize) return;
    app.tree.zoom(img, FIT_PADDING);
    /*
      控制台是浮在它上面的一层,所以居中会把图推到控制台底下去(两种模式
      整棵树上移到顶对齐。
    */
    const top = img.getBounds('box', 'world').y;
    app.tree.y = ((app.tree.y as number) ?? 0) - (top - RAIL_INSET);
  }, []);

  const syncCounts = useCallback(() => {
    setUndoCount(undoRef.current.length);
    setRedoCount(redoRef.current.length);
    const count =
      (maskLayerRef.current?.children?.length ?? 0) +
      (annoLayerRef.current?.children?.length ?? 0);
    liveRef.current.onDrawingChange?.(count);
  }, []);

  const pushHistory = useCallback(
    (op: HistoryOp) => {
      undoRef.current.push(op);
      // redo 分叉作废:栈里 add 操作的元素已不在画布上,当场销毁防泄漏。
      redoRef.current.forEach((dead) => {
        if (dead.kind === 'add') dead.els.forEach((el) => el.destroy());
      });
      redoRef.current = [];
      syncCounts();
    },
    [syncCounts]
  );

  const undo = useCallback(() => {
    const op = undoRef.current.pop();
    if (!op) return;
    appRef.current?.editor.cancel();
    if (op.kind === 'add') op.els.forEach((el) => el.remove());
    else op.els.forEach((el) => op.layer.add(el));
    redoRef.current.push(op);
    syncCounts();
  }, [syncCounts]);

  const redo = useCallback(() => {
    const op = redoRef.current.pop();
    if (!op) return;
    appRef.current?.editor.cancel();
    if (op.kind === 'add') op.els.forEach((el) => op.layer.add(el));
    else op.els.forEach((el) => el.remove());
    undoRef.current.push(op);
    syncCounts();
  }, [syncCounts]);

  /** 清空两层绘制与撤销栈(不动图片)。 */
  const clearDrawings = useCallback(() => {
    appRef.current?.editor.cancel();
    drawingRef.current = null;
    pendingTextRef.current = null;
    for (const layer of [maskLayerRef.current, annoLayerRef.current]) {
      [...(layer?.children ?? [])].forEach((el) => el.destroy());
    }
    // 栈里不在画布上的孤儿:undo 栈的 remove 元素、redo 栈的 add 元素。
    undoRef.current.forEach((op) => {
      if (op.kind === 'remove') op.els.forEach((el) => el.destroy());
    });
    redoRef.current.forEach((op) => {
      if (op.kind === 'add') op.els.forEach((el) => el.destroy());
    });
    undoRef.current = [];
    redoRef.current = [];
    syncCounts();
  }, [syncCounts]);

  // ---- leafer App 初始化(一次) ----
  useEffect(() => {
    let disposed = false;
    loadLeafer().then((kit) => {
      if (disposed || !viewRef.current) return;
      const app = new kit.App({
        view: viewRef.current,
        // 'draw' 关掉 design 模式的滚轮缩放/无限画布手势 —— 缩放只走右侧
        tree: { type: 'draw' },
        editor: {},
      });
      const stage = new kit.Group();
      const maskLayer = new kit.Group();
      const annoLayer = new kit.Group();
      stage.add(maskLayer);
      stage.add(annoLayer);
      app.tree.add(stage);

      kitRef.current = kit;
      appRef.current = app;
      stageRef.current = stage;
      maskLayerRef.current = maskLayer;
      annoLayerRef.current = annoLayer;
      setReady(true);
    });
    return () => {
      disposed = true;
      appRef.current?.destroy();
      appRef.current = null;
      kitRef.current = null;
      stageRef.current = null;
      maskLayerRef.current = null;
      annoLayerRef.current = null;
      imageRef.current = null;
      undoRef.current = [];
      redoRef.current = [];
      setReady(false);
    };
  }, []);

  // ---- 源图装载(src 变化) ----
  useEffect(() => {
    const kit = kitRef.current;
    const stage = stageRef.current;
    if (!ready || !kit || !stage) return;
    setLoadError(false);
    setImgSize(null);
    clearDrawings();
    imageRef.current?.destroy();

    // corsSafeUrl:CORS 请求走独立缓存键,绕开无 ACAO 的展示用边缘副本。
    const img = new kit.Image({ url: corsSafeUrl(src) });
    imageRef.current = img;
    img.once(kit.ImageEvent.LOADED, (e: ImageEvent) => {
      const w = e.image?.width ?? 0;
      const h = e.image?.height ?? 0;
      if (!w || !h) return;
      // 元素尺寸 = 原始像素:逻辑坐标系与图片像素系重合,导出零换算。
      img.width = w;
      img.height = h;
      setImgSize({ w, h });
    });
    // 头号历史事故:media 域漏配 CORS 时 leafer(crossOrigin)拿不到位图。
    // 这里显式进入降级态:DOM <img> 兜底显示 + 绘制禁用提示,绝不再黑屏。
    img.once(kit.ImageEvent.ERROR, () => setLoadError(true));
    stage.addAt(img, 0);
  }, [src, ready, clearDrawings]);

  // ---- 图就绪后 fit 视口 ----
  useEffect(() => {
    if (!imgSize || !ready) return;
    fitView();
  }, [imgSize, ready, fitView]);

  // ---- 容器尺寸变化:leafer 自动跟,视口重新 fit ----
  useEffect(() => {
    const el = viewRef.current;
    if (!el || !ready) return;
    const observer = new ResizeObserver(() => fitView());
    observer.observe(el);
    return () => observer.disconnect();
  }, [ready, fitView]);

  // ---- 模式切换:清空绘制、回默认工具 ----
  useEffect(() => {
    if (!ready) return;
    clearDrawings();
    setTool(mode === 'area' ? 'brush' : 'arrow');
    setPopover(null);
  }, [mode, ready, clearDrawings]);

  // ---- Select 工具开关 editor(元素 editable + 取消选中) ----
  useEffect(() => {
    if (!ready) return;
    const selectMode = tool === 'select';
    (annoLayerRef.current?.children ?? []).forEach((el) => {
      el.editable = selectMode;
    });
    if (!selectMode) appRef.current?.editor.cancel();
  }, [tool, ready]);

  // ---- 绘制指针事件(绑一次,读 liveRef) ----
  useEffect(() => {
    if (!ready) return;
    const app = appRef.current;
    const kit = kitRef.current;
    if (!app || !kit) return;

    const onDown = (e: LeaferPointerEvent) => {
      const live = liveRef.current;
      setPopover(null);
      // 文字原位编辑中的任何点击只负责收尾(text-editor 自己关闭并触发
      // CLOSE),不能同时落新笔画/新文字 —— 否则点外面提交文字的那一下
      // 会顺手多画一个元素(实测踩过)。
      if (app.editor.innerEditing) return;
      if (live.tool === 'move') {
        const tree = app.tree;
        viewDragRef.current = {
          sx: e.x,
          sy: e.y,
          tx: (tree.x as number) ?? 0,
          ty: (tree.y as number) ?? 0,
        };
        return;
      }
      if (!live.drawable || live.loadError || !live.imgSize) return;
      if (live.tool === 'select') return; // editor 接管

      const p = e.getPagePoint();
      const scale = viewScale();
      // 档位是屏幕观感,除以视口倍率折成图片坐标系的逻辑粗细 —— 所画即所得。
      const strokeWidth = SIZE_LEVELS[live.sizeIdx] / scale;
      const layer = live.mode === 'area' ? maskLayerRef.current : annoLayerRef.current;
      if (!layer) return;

      if (live.tool === 'text') {
        // 占位文字不能为空:空 Text 没有 bounds,text-editor 的原位编辑框
        // 附着不上去(实测),用户会以为点了没反应。
        const t = new kit.Text({
          x: p.x,
          y: p.y,
          text: 'Text',
          fill: live.color,
          fontSize: TEXT_SIZES[live.sizeIdx] / scale,
          editable: true,
        });
        layer.add(t);
        pendingTextRef.current = t;
        // select 与原位编辑要等本帧渲染出 bounds,下一帧再开(text-editor
        // 插件的编辑框按元素 bounds 定位)。
        requestAnimationFrame(() => {
          const editor = appRef.current?.editor;
          if (!editor || pendingTextRef.current !== t) return;
          editor.select(t as IUI);
          editor.openInnerEditor(t as IUI);
        });
        return;
      }

      if (live.tool === 'brush' || live.tool === 'erase') {
        const el = new kit.Line({
          points: [p.x, p.y, p.x, p.y],
          stroke: live.mode === 'area' ? AREA_MASK_COLOR : live.color,
          strokeWidth,
          strokeCap: 'round',
          strokeJoin: 'round',
          // Area 的 Remove 与 Annotate 的 Eraser 同一语义:只擦本层绘制,
          // eraser 的作用域就是所在 Group,擦不穿下面的源图。
          ...(live.tool === 'erase' ? { eraser: true } : null),
        });
        layer.add(el);
        drawingRef.current = { kind: 'stroke', el, points: [p.x, p.y] };
        return;
      }

      if (live.tool === 'rect') {
        const el = new kit.Rect({
          x: p.x,
          y: p.y,
          width: 1,
          height: 1,
          fill: 'transparent',
          stroke: live.color,
          strokeWidth,
        });
        layer.add(el);
        drawingRef.current = { kind: 'rect', el, origin: p };
        return;
      }

      if (live.tool === 'arrow') {
        const el = new kit.Arrow({
          points: [p.x, p.y, p.x, p.y],
          stroke: live.color,
          strokeWidth,
          strokeCap: 'round',
          strokeJoin: 'round',
          endArrow: 'angle',
        });
        layer.add(el);
        drawingRef.current = { kind: 'arrow', el, origin: p };
      }
    };

    const onMove = (e: LeaferPointerEvent) => {
      const dragView = viewDragRef.current;
      if (dragView) {
        app.tree.x = dragView.tx + (e.x - dragView.sx);
        app.tree.y = dragView.ty + (e.y - dragView.sy);
        return;
      }
      const drawing = drawingRef.current;
      if (!drawing) return;
      const p = e.getPagePoint();
      if (drawing.kind === 'stroke') {
        drawing.points.push(p.x, p.y);
        drawing.el.points = [...drawing.points];
      } else if (drawing.kind === 'rect') {
        drawing.el.x = Math.min(drawing.origin.x, p.x);
        drawing.el.y = Math.min(drawing.origin.y, p.y);
        drawing.el.width = Math.max(1, Math.abs(p.x - drawing.origin.x));
        drawing.el.height = Math.max(1, Math.abs(p.y - drawing.origin.y));
      } else {
        drawing.el.points = [drawing.origin.x, drawing.origin.y, p.x, p.y];
      }
    };

    const onUp = () => {
      viewDragRef.current = null;
      const drawing = drawingRef.current;
      drawingRef.current = null;
      if (!drawing) return;
      const layer = liveRef.current.mode === 'area' ? maskLayerRef.current : annoLayerRef.current;
      if (!layer) return;
      // 零位移的矩形/箭头是误触,不入栈(阈值按屏幕 3px 折算)。
      const min = 3 / viewScale();
      const degenerate =
        (drawing.kind === 'rect' &&
          ((drawing.el.width as number) ?? 0) < min &&
          ((drawing.el.height as number) ?? 0) < min) ||
        (drawing.kind === 'arrow' &&
          (() => {
            const pts = (drawing.el.points as number[]) ?? [];
            return (
              Math.abs((pts[2] ?? 0) - (pts[0] ?? 0)) < min &&
              Math.abs((pts[3] ?? 0) - (pts[1] ?? 0)) < min
            );
          })());
      if (degenerate) {
        drawing.el.destroy();
        return;
      }
      pushHistory({ kind: 'add', els: [drawing.el], layer });
    };

    app.on(kit.PointerEvent.DOWN, onDown);
    app.on(kit.PointerEvent.MOVE, onMove);
    app.on(kit.PointerEvent.UP, onUp);
    return () => {
      app.off(kit.PointerEvent.DOWN, onDown);
      app.off(kit.PointerEvent.MOVE, onMove);
      app.off(kit.PointerEvent.UP, onUp);
    };
  }, [ready, pushHistory, viewScale]);

  // ---- 文字原位编辑收尾:空文本丢弃,有内容才入撤销栈 ----
  useEffect(() => {
    if (!ready) return;
    const app = appRef.current;
    const kit = kitRef.current;
    if (!app || !kit) return;
    const onClose = () => {
      const t = pendingTextRef.current;
      pendingTextRef.current = null;
      if (!t) return;
      const layer = annoLayerRef.current;
      if (!layer) return;
      const content = String(t.text ?? '').trim();
      if (!content) {
        t.destroy();
        syncCounts();
        return;
      }
      if (liveRef.current.tool !== 'select') t.editable = false;
      app.editor.cancel();
      pushHistory({ kind: 'add', els: [t as IUI], layer });
    };
    app.editor.on(kit.InnerEditorEvent.CLOSE, onClose);
    return () => {
      app.editor.off(kit.InnerEditorEvent.CLOSE, onClose);
    };
  }, [ready, pushHistory, syncCounts]);

  // ---- Delete/Backspace 删除选中(Select 工具;文字编辑中不响应) ----
  useEffect(() => {
    if (!ready) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return;
      const app = appRef.current;
      if (!app || app.editor.innerEditing) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const els = [...app.editor.list];
      if (els.length === 0) return;
      const layer = annoLayerRef.current;
      if (!layer) return;
      app.editor.cancel();
      els.forEach((el) => el.remove());
      pushHistory({ kind: 'remove', els, layer });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ready, pushHistory]);

  useImperativeHandle(
    ref,
    () => ({
      exportComposite: async () => {
        const stage = stageRef.current;
        const { imgSize: size, loadError: failed } = liveRef.current;
        const count =
          (maskLayerRef.current?.children?.length ?? 0) +
          (annoLayerRef.current?.children?.length ?? 0);
        if (!stage || !size || failed || count === 0) return null;
        appRef.current?.editor.cancel();
        try {
          const result = await stage.export('png', {
            blob: true,
            clip: { x: 0, y: 0, width: size.w, height: size.h },
            pixelRatio: 1,
          });
          return result.data instanceof Blob ? result.data : null;
        } catch {
          // 跨域污染等情况:退化为 null,由调用方回退提交原图。
          return null;
        }
      },
      exportMask: async () => {
        const layer = maskLayerRef.current;
        const { imgSize: size } = liveRef.current;
        const els = layer?.children ?? [];
        if (!layer || !size || els.length === 0) return null;
        // 涂抹是半透明红,mask 要黑底白迹:导出前临时改白,导出后还原。
        const prev = els.map((el) => ({ el, stroke: el.stroke }));
        els.forEach((el) => {
          if (!el.eraser) el.stroke = '#ffffff';
        });
        try {
          const result = await layer.export('png', {
            blob: true,
            clip: { x: 0, y: 0, width: size.w, height: size.h },
            fill: '#000000',
            pixelRatio: 1,
          });
          return result.data instanceof Blob ? result.data : null;
        } catch {
          return null;
        } finally {
          prev.forEach(({ el, stroke }) => {
            el.stroke = stroke;
          });
        }
      },
      zoomIn: () => appRef.current?.tree.zoom('in'),
      zoomOut: () => appRef.current?.tree.zoom('out'),
      fitToCanvas: () => fitView(),
    }),
    [fitView]
  );

  const rail = mode === 'area' ? AREA_RAIL : ANNOTATE_RAIL;
  const cursorClass = !drawable
    ? 'cursor-default'
    : tool === 'move'
      ? 'cursor-grab'
      : tool === 'select'
        ? 'cursor-default'
        : tool === 'text'
          ? 'cursor-text'
          : 'cursor-crosshair';

  /*
    两条条都**贴面板内缘固定**(左右各 16、顶 16)——2026-08-16 复量纠正:
    此前是锚图片左右缘外侧,于是换一张不同比例的图、或缩放一下,两条条就
  */
  const railStyle: CSSProperties = { left: RAIL_INSET, top: RAIL_INSET };
  const actionRailStyle: CSSProperties = { right: RAIL_INSET, top: RAIL_INSET };

  return (
    <div
      className="relative h-full min-h-[240px] w-full overflow-hidden"
      data-testid="edit-canvas"
    >
      <div ref={viewRef} className={`absolute inset-0 ${cursorClass}`} />

      {loadError && (
        /*
          降级态:leafer(带 crossOrigin)加载失败 —— 典型原因是 media 域
          CORS 缺失。退回普通 <img> 至少把图显示出来,绘制/导出明确关闭。
        */
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt="Image being edited"
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full object-contain"
        />
      )}
      {loadError && drawable && (
        <p
          role="alert"
          className="absolute inset-x-3 top-2 z-20 rounded-[8px] bg-black/70 px-2 py-1 text-center text-[11px] text-[#ff6b81]"
        >
          图片跨域受限，标注暂不可用；提交时将发送未标注原图
        </p>
      )}

      {actionRail && (
        <div className="absolute z-10" style={actionRailStyle}>
          {actionRail}
        </div>
      )}

      {drawable && !loadError && (
        <div className="absolute z-10" style={railStyle}>
          <div
            role="toolbar"
            aria-label="Drawing tools"
            className="flex flex-col gap-2"
          >
            {(() => {
              /*
                2026-08-16 复量,壳的五个数全换过一遍:块 r8 / 底 #1b1d1f
                (不透明,不是 95% 的 #1b1c1e)/ 1px rgba(214,225,255,.02) 边 /
                内距 4 / 键距 4;键本身 36 见方 r10(此前 28 见方 r8),图标 16。
              */
              const groups: ToolSpec[][] = [[]];
              for (const spec of rail) {
                groups[groups.length - 1].push(spec);
                if (spec.gapAfter) groups.push([]);
              }
              return groups
                .filter((group) => group.length > 0)
                .map((group, groupIdx) => (
                  <div
                    key={groupIdx}
                    className="flex flex-col gap-1 rounded-[8px] border border-[rgba(214,225,255,0.02)] bg-[#1b1d1f] p-1"
                  >
                    {group.map((spec) => {
                      const isHistory = spec.tool === 'undo' || spec.tool === 'redo';
                      const historyDisabled =
                        spec.tool === 'undo'
                          ? undoCount === 0
                          : spec.tool === 'redo'
                            ? redoCount === 0
                            : false;
                      const active =
                        spec.tool === tool ||
                        (spec.tool === 'size' && popover === 'size') ||
                        (spec.tool === 'color' && popover === 'color');
                      return (
                        <div key={spec.label} className="relative">
                          <button
                            type="button"
                            aria-label={spec.label}
                            title={spec.label}
                            aria-pressed={isHistory ? undefined : active}
                            disabled={historyDisabled}
                            onClick={() => {
                              if (spec.tool === 'undo') undo();
                              else if (spec.tool === 'redo') redo();
                              else if (spec.tool === 'size' || spec.tool === 'color') {
                                setPopover((prev) =>
                                  prev === spec.tool ? null : (spec.tool as 'size' | 'color')
                                );
                              } else {
                                setTool(spec.tool as Tool);
                                setPopover(null);
                              }
                            }}
                            className={`flex size-9 items-center justify-center rounded-[10px] transition-colors ${
                              historyDisabled
                                ? 'cursor-default text-[rgba(217,237,255,0.36)]'
                                : active
                                  ? 'cursor-pointer bg-[rgba(211,237,248,0.11)] text-white'
                                  : 'cursor-pointer text-[#b0b4ba] hover:bg-[rgba(211,237,248,0.06)] hover:text-white'
                            }`}
                          >
                            {spec.tool === 'color' ? (
                              <span
                                className="size-4 rounded-full"
                                style={{ backgroundColor: color }}
                              />
                            ) : spec.tool === 'size' ? (
                              <span
                                className="rounded-full bg-current"
                                style={{
                                  width: 5 + sizeIdx * 2,
                                  height: 5 + sizeIdx * 2,
                                }}
                              />
                            ) : spec.tool === 'undo' ? (
                              <Undo2 size={16} />
                            ) : spec.tool === 'redo' ? (
                              <Redo2 size={16} />
                            ) : spec.tool === 'erase' && mode === 'area' ? (
                              <PencilOff size={16} />
                            ) : (
                              (() => {
                                const Icon = TOOL_ICONS[spec.tool as Tool];
                                return <Icon size={16} />;
                              })()
                            )}
                          </button>

                          {/*
                            Size 弹层:横排 5 档,与按钮顶对齐、左缘距条 18
                            (2026-08-16 复量 [76,412 238×54]:底 #1b1d1f、
                            r8、内距 `8 12`、档距 8;档 36 见方 r10,选中垫
                            #696e77 而不是白色半透明)。
                          */}
                          {spec.tool === 'size' && popover === 'size' && (
                            <div
                              role="group"
                              aria-label="Brush size"
                              className="absolute top-0 left-[calc(100%+18px)] z-20 flex w-max items-center gap-2 rounded-[8px] bg-[#1b1d1f] px-3 py-2 shadow-lg"
                            >
                              {SIZE_LEVELS.map((px, idx) => (
                                <button
                                  key={px}
                                  type="button"
                                  aria-label={`Size ${idx + 1}`}
                                  aria-pressed={idx === sizeIdx}
                                  onClick={() => {
                                    setSizeIdx(idx);
                                    setPopover(null);
                                  }}
                                  className={`flex size-9 items-center justify-center rounded-[10px] ${
                                    idx === sizeIdx
                                      ? 'cursor-pointer bg-[#696e77]'
                                      : 'cursor-pointer hover:bg-[rgba(211,237,248,0.06)]'
                                  }`}
                                >
                                  <span
                                    className="rotate-45 rounded-full bg-[#e6e8ea]"
                                    style={{
                                      width: 3 + idx * 2.5,
                                      height: 3 + idx * 2.5,
                                    }}
                                  />
                                </button>
                              ))}
                            </div>
                          )}

                          {/*
                            Color 弹层:3×3 九宫格,红为默认。复量
                            [76,372 142×142]:底 **#16181a**(与 Size 弹层的
                            #1b1d1f 不同,两处各用各的)、r8、内距 8、格距 8;
                            格 36 见方 r10 里放一颗 16 的色点,选中垫 #696e77
                            —— 不是此前那圈白 ring。
                          */}
                          {spec.tool === 'color' && popover === 'color' && (
                            <div
                              role="group"
                              aria-label="Annotation color"
                              className="absolute top-0 left-[calc(100%+18px)] z-20 grid w-max grid-cols-3 gap-2 rounded-[8px] bg-[#16181a] p-2 shadow-lg"
                            >
                              {ANNOTATE_COLORS.map((entry) => (
                                <button
                                  key={entry}
                                  type="button"
                                  aria-label={`Color ${entry}`}
                                  aria-pressed={entry === color}
                                  onClick={() => {
                                    setColor(entry);
                                    setPopover(null);
                                  }}
                                  className={`flex size-9 cursor-pointer items-center justify-center rounded-[10px] transition-colors ${
                                    entry === color
                                      ? 'bg-[#696e77]'
                                      : 'hover:bg-[rgba(211,237,248,0.06)]'
                                  }`}
                                >
                                  <span
                                    className="size-4 rounded-full"
                                    style={{ backgroundColor: entry }}
                                  />
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ));
            })()}
          </div>
        </div>
      )}
    </div>
  );
});
