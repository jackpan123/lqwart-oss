// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { StudioScene3D } from '@/shared/blocks/studio/studio-scene-3d';
import { CanvasDocument } from '@/shared/contracts/director-canvas';
import {
  defaultScene3D,
  DirectorScene3D,
  POSE_PRESETS,
} from '@/shared/contracts/director-scene-3d';

const engine = vi.hoisted(() => ({
  update: vi.fn(),
  select: vi.fn(),
  mode: vi.fn(),
  view: vi.fn(),
  axis: vi.fn(),
  move: vi.fn(),
  snapshot: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('@/shared/blocks/studio/studio-scene-3d-renderer', () => ({
  createScene3DRenderer: () => engine,
}));
vi.mock('@/shared/components/ui/dialog', () => ({
  Dialog: ({ children }: any) => children,
  DialogContent: ({ children }: any) => <div>{children}</div>,
  DialogTitle: ({ children }: any) => <h2>{children}</h2>,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it('keeps scene and every partial pose through canvas validation; rejects oversized or invalid scenes', () => {
  const scene = defaultScene3D();
  for (const pose of Object.values(POSE_PRESETS)) {
    scene.objects[0].pose = pose;
    expect(DirectorScene3D.safeParse(scene).success).toBe(true);
  }
  const result = CanvasDocument.parse({
    schemaVersion: 1,
    nodes: [],
    edges: [],
    groups: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    pipeline: { scene3d: scene },
  });
  expect(result.pipeline?.scene3d).toEqual(scene);
  expect(
    DirectorScene3D.safeParse({
      ...scene,
      objects: Array(101).fill(scene.objects[0]),
    }).success
  ).toBe(false);
  expect(
    DirectorScene3D.safeParse({
      ...scene,
      objects: [{ ...scene.objects[0], scale: [0, 1, 1] }],
    }).success
  ).toBe(false);
});
it('edits and undoes actual scene data, restores saved poses, and captures without a generation callback', async () => {
  const onChange = vi.fn(),
    onCapture = vi.fn().mockResolvedValue(undefined);
  engine.snapshot.mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
  const ui = render(
    <StudioScene3D
      onImport={vi.fn()}
      onChange={onChange}
      onClose={vi.fn()}
      onCapture={onCapture}
    />
  );
  await waitFor(() => expect(engine.update).toHaveBeenCalled());
  fireEvent.click(ui.getByRole('button', { name: '角色01' }));
  fireEvent.change(ui.getByLabelText('位置 X'), { target: { value: '2' } });
  await waitFor(() =>
    expect(onChange.mock.lastCall?.[0].objects[0].position[0]).toBe(2)
  );
  fireEvent.click(ui.getByRole('button', { name: '撤销' }));
  expect(onChange.mock.lastCall?.[0].objects[0].position[0]).toBe(0);
  fireEvent.click(ui.getByRole('button', { name: '重做' }));
  expect(onChange.mock.lastCall?.[0].objects[0].position[0]).toBe(2);
  fireEvent.click(ui.getByRole('button', { name: '姿势' }));
  fireEvent.click(ui.getByRole('button', { name: '招手' }));
  const saved = onChange.mock.lastCall![0];
  expect(saved.objects[0].pose).toEqual(POSE_PRESETS['招手']);
  fireEvent.click(ui.getByRole('button', { name: '截图到画布' }));
  await waitFor(() =>
    expect(onCapture).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'director-3d.png', type: 'image/png' })
    )
  );
  ui.unmount();
  render(
    <StudioScene3D
      onImport={vi.fn()}
      initial={saved}
      onChange={onChange}
      onClose={vi.fn()}
      onCapture={onCapture}
    />
  );
  await waitFor(() => expect(engine.update).toHaveBeenLastCalledWith(saved));
});

it('allows clearing a numeric field before typing a negative decimal, without restoring old digits', async () => {
  const onChange = vi.fn();
  const ui = render(
    <StudioScene3D
      onImport={vi.fn()}
      onChange={onChange}
      onClose={vi.fn()}
      onCapture={vi.fn()}
    />
  );
  await waitFor(() => expect(engine.update).toHaveBeenCalled());
  fireEvent.click(ui.getByRole('button', { name: '角色01' }));
  const field = ui.getByLabelText('位置 X') as HTMLInputElement;
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: '' } });
  expect(field.value).toBe('');
  fireEvent.change(field, { target: { value: '-1.2' } });
  fireEvent.blur(field);
  expect(onChange.mock.lastCall?.[0].objects[0].position[0]).toBe(-1.2);
  expect(field.value).toBe('-1.2');
});

it('updates semantic joints from sliders as one undoable gesture and supports reverse axis views', async () => {
  const onChange = vi.fn();
  const ui = render(
    <StudioScene3D
      onImport={vi.fn()}
      onChange={onChange}
      onClose={vi.fn()}
      onCapture={vi.fn()}
    />
  );
  await waitFor(() => expect(engine.update).toHaveBeenCalled());
  fireEvent.click(ui.getByRole('button', { name: '角色01' }));
  fireEvent.click(ui.getByRole('button', { name: '姿势' }));
  const slider = ui.getByLabelText('左肩 · 外展 滑杆');
  fireEvent.pointerDown(slider);
  fireEvent.change(slider, { target: { value: '30' } });
  fireEvent.change(slider, { target: { value: '60' } });
  fireEvent.pointerUp(slider);
  expect(onChange.mock.lastCall?.[0].objects[0].pose.leftShoulder).toEqual([
    0, 0, -60,
  ]);
  fireEvent.click(ui.getByRole('button', { name: '撤销' }));
  expect(onChange.mock.lastCall?.[0].objects[0].pose).toBeUndefined();
  fireEvent.click(ui.getByRole('button', { name: '切换到 X 反向视图' }));
  expect(engine.axis).toHaveBeenCalledWith('x', -1);
});
