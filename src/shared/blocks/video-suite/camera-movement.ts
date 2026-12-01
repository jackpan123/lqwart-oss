export interface VideoCameraMove {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly imageKey: string;
  readonly stillImageKey: string;
}

const move = <const Id extends string>(
  id: Id,
  label: string,
  description: string
): VideoCameraMove & { readonly id: Id } => ({
  id,
  label,
  description,
  imageKey: `/suite/presets/camera-movement/${id}.webp`,
  stillImageKey: `/suite/presets/camera-movement/${id}_still.webp`,
});

export const VIDEO_CAMERA_MOVES = [
  move('pan_left', 'Pan Left', 'Pan smoothly right to left.'),
  move('pan_right', 'Pan Right', 'Pan smoothly left to right.'),
  move('tilt_up', 'Tilt Up', 'Tilt upward to reveal.'),
  move('tilt_down', 'Tilt Down', 'Tilt downward onto the subject.'),
  move('zoom_in', 'Zoom In', 'Smooth optical zoom in.'),
  move('zoom_out', 'Zoom Out', 'Smooth optical pull back.'),
  move('tracking_shot', 'Tracking Shot', 'Track alongside the subject.'),
  move('follow_shot', 'Follow Shot', 'Follow behind the subject.'),
  move('orbit_360', 'Orbit 360', 'Circle fully around.'),
  move('crane_shot', 'Crane Shot', 'Rise up on a crane.'),
  move('jib_shot', 'Jib Shot', 'Arc high to low.'),
  move('drone_fly_through', 'Drone Fly-through', 'Aerial fly-through.'),
  move('fpv_drone', 'FPV Drone', 'Fast reactive FPV.'),
] as const satisfies readonly VideoCameraMove[];

export type CameraMoveId = (typeof VIDEO_CAMERA_MOVES)[number]['id'];
type CanonicalVideoCameraMove = (typeof VIDEO_CAMERA_MOVES)[number];

const CAMERA_MOVE_BY_ID: ReadonlyMap<string, CanonicalVideoCameraMove> =
  new Map(
    VIDEO_CAMERA_MOVES.map((cameraMove) => [cameraMove.id, cameraMove] as const)
  );

export const cameraMoveById = (
  id: string | null
): CanonicalVideoCameraMove | null =>
  id ? (CAMERA_MOVE_BY_ID.get(id) ?? null) : null;

export const replaceCameraMove = (
  _current: string | null,
  next: string | null
): CameraMoveId | null => cameraMoveById(next)?.id ?? null;

export const clearCameraMove = (_current: string | null): null => {
  void _current;
  return null;
};

export const composeCameraPrompt = (
  text: string,
  cameraMoveId: string | null
): string => {
  const trimmedText = text.trim();
  const instruction = cameraMoveById(cameraMoveId)?.description ?? '';

  return [trimmedText, instruction].filter(Boolean).join(' ');
};
