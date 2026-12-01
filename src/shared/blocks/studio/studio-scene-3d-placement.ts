import type { CanvasDocument } from '@/shared/contracts/director-canvas';

/** Keep local captures clear of the 3D tool and visible free-canvas cards. */
export function sceneCapturePosition(
  document: CanvasDocument,
  fallback: { x: number; y: number }
) {
  const positions = document.pipeline?.positions ?? {};
  const anchor = positions['scene3d-tool'] ?? fallback;
  const visible = new Set(document.pipeline?.visibleNodeIds ?? []);
  const occupied = document.nodes
    .filter((node) => visible.has(node.id))
    .map((node) => positions[node.id] ?? node.position);
  const candidate = { x: anchor.x, y: anchor.y + 180 };
  // Asset cards are 260px wide. Leave room for their title, ports and border.
  // Move below each conflicting card; this cannot revisit an earlier blocker.
  for (let attempt = 0; attempt <= occupied.length; attempt++) {
    const collision = occupied.find(
      (at) =>
        Math.abs(at.x - candidate.x) < 320 &&
        at.y < candidate.y + 240 &&
        at.y + 240 > candidate.y
    );
    if (!collision) return candidate;
    candidate.y = collision.y + 260;
  }
  return candidate;
}
