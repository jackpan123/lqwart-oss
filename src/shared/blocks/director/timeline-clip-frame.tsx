'use client';

/**
 * 压一条 2px 白色握把(高度 inset 28%)—— 视觉上就是一段胶片的齿孔边。
 * `data-trim-edge` 在两份 DOM 里都是 0 次 —— 只有选中的 clip 才挂,与
 * `timeline-selection-toolbar` 同样 0 次(那两份快照都没有选中项)互相印证。
 */
import { CLIP_EDGE_INSET, CLIP_PAD } from './timeline-model';

export function TimelineClipFrame({
  selected,
  widthPx,
  accentColor,
  onTrimPointerDown,
  trimmingEdge,
}: {
  selected: boolean;
  /** clip 外层宽(px),决定粗边收窄到多少。 */
  widthPx: number;
  accentColor: string;
  /** 缺省 = 该 clip 不可裁(锁轨/只读),只画框不挂把手。 */
  onTrimPointerDown?: (e: React.PointerEvent, edge: 'left' | 'right') => void;
  trimmingEdge?: 'left' | 'right' | null;
}) {
  // r = 左右粗边宽;窄 clip 上按半宽收敛,免得两条边把内容盖死。
  const border = Math.min(7, widthPx / 2 + CLIP_EDGE_INSET);
  const outset = Math.max(0, border - CLIP_PAD);
  const gripOffset = Math.max(0, (border - 2) / 2);
  const handleWidth = Math.min(12 + CLIP_PAD, border / 2 + CLIP_PAD);

  return (
    <>
      <div
        className="pointer-events-none absolute inset-y-0 z-20 transition-opacity duration-150 ease-out"
        style={{ left: -outset, right: -outset, opacity: selected ? 1 : 0 }}
      >
        <div
          className="absolute inset-0 rounded-[6px]"
          style={{
            borderStyle: 'solid',
            borderColor: accentColor,
            borderTopWidth: 2,
            borderBottomWidth: 2,
            borderLeftWidth: border,
            borderRightWidth: border,
          }}
        />
        <span
          className="pointer-events-none absolute rounded-[10px] bg-white"
          style={{ left: gripOffset, top: '28%', bottom: '28%', width: 2 }}
        />
        <span
          className="pointer-events-none absolute rounded-[10px] bg-white"
          style={{ right: gripOffset, top: '28%', bottom: '28%', width: 2 }}
        />
      </div>
      {selected && onTrimPointerDown ? (
        <>
          {(['left', 'right'] as const).map((edge) => (
            <span
              key={edge}
              role="presentation"
              data-trim-edge={edge}
              onPointerDown={(e) => onTrimPointerDown(e, edge)}
              onClick={(e) => e.stopPropagation()}
              className={`pointer-events-auto absolute top-0 z-30 h-full cursor-col-resize ${
                trimmingEdge === edge ? 'bg-white/20' : ''
              }`}
              style={{ [edge]: -outset, width: handleWidth } as React.CSSProperties}
            />
          ))}
        </>
      ) : null}
    </>
  );
}
