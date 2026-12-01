import { z } from 'zod';

const coordinate = z.number().finite().min(-1000).max(1000);
const vector = z.tuple([coordinate, coordinate, coordinate]);
export const SCENE_KINDS = [
  'character',
  'box',
  'sphere',
  'cylinder',
  'torus',
  'cone',
  'pyramid',
  'camera',
  'model',
] as const;
export const JOINTS = [
  'body',
  'torso',
  'head',
  'leftShoulder',
  'rightShoulder',
  'leftElbow',
  'rightElbow',
  'leftHip',
  'rightHip',
  'leftKnee',
  'rightKnee',
] as const;
const SCENE_ASSET_PATH =
  /^\/uploads\/director3d\/[a-zA-Z0-9_/-]+\/[a-f0-9-]+\.(glb|png|jpg|webp)$/;

/**
 * Imported 3D assets must live in our own media bucket
 * (NEXT_PUBLIC_MEDIA_BASE_URL) under uploads/director3d/. Read at parse time so
 * the check follows the deployment's configured base.
 */
export function isSceneAssetUrl(value: string): boolean {
  const base = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '').replace(/\/+$/, '');
  if (!base.startsWith('https://') || !value.startsWith(`${base}/`)) return false;
  return SCENE_ASSET_PATH.test(value.slice(base.length));
}

export const SceneAssetUrl = z
  .string()
  .max(1000)
  .refine(isSceneAssetUrl, 'Scene assets must come from the media bucket');
export const SceneObject3D = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(120),
  kind: z.enum(SCENE_KINDS),
  position: vector,
  rotation: vector,
  scale: z.tuple([
    z.number().min(0.05).max(20),
    z.number().min(0.05).max(20),
    z.number().min(0.05).max(20),
  ]),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  visible: z.boolean(),
  locked: z.boolean(),
  pose: z
    .record(z.string(), vector)
    .refine((pose) =>
      Object.keys(pose).every((key) =>
        (JOINTS as readonly string[]).includes(key)
      )
    )
    .optional(),
  modelUrl: SceneAssetUrl.optional(),
  target: vector.optional(),
  fov: z.number().min(10).max(120).optional(),
});
export type SceneObject3D = z.infer<typeof SceneObject3D>;
export const DirectorScene3D = z.object({
  objects: z.array(SceneObject3D).max(100),
  panorama: z
    .object({
      url: SceneAssetUrl,
      name: z.string().max(120),
      rotation: z.number().min(-180).max(180),
      radius: z.number().min(5).max(500),
    })
    .optional(),
  background: z.string().regex(/^#[0-9a-f]{6}$/i),
  grid: z.boolean(),
  labels: z.boolean(),
  snap: z.boolean(),
  groundOpacity: z.number().min(0).max(1),
  groundHeight: z.number().min(-10).max(10),
  scale: z.number().min(0.1).max(10),
  aspect: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4']),
});
export type DirectorScene3D = z.infer<typeof DirectorScene3D>;
export function newSceneObject3D(
  kind: SceneObject3D['kind'],
  id: string,
  name: string
): SceneObject3D {
  return {
    id,
    name,
    kind,
    position: kind === 'camera' ? [0, 1.72, 7.21] : [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    color: kind === 'character' ? '#315bcb' : '#b4b9c4',
    visible: true,
    locked: false,
    ...(kind === 'camera'
      ? { target: [0, 1.05, 0] as [number, number, number], fov: 50 }
      : {}),
  };
}
export function defaultScene3D(): DirectorScene3D {
  return {
    objects: [
      newSceneObject3D('character', 'character-1', '角色01'),
      newSceneObject3D('camera', 'camera-1', '机位01'),
    ],
    background: '#2b303a',
    grid: true,
    labels: true,
    snap: false,
    groundOpacity: 0.4,
    groundHeight: 0,
    scale: 1,
    aspect: '16:9',
  };
}
// Joint rotations are degrees. A fresh preset replaces, rather than accumulates, the old pose.
export const POSE_PRESETS: Record<
  string,
  NonNullable<SceneObject3D['pose']>
> = {
  站立: {},
  T型: { leftShoulder: [0, 0, -90], rightShoulder: [0, 0, 90] },
  行走: {
    leftHip: [-28, 0, 0],
    rightHip: [25, 0, 0],
    leftShoulder: [25, 0, 0],
    rightShoulder: [-25, 0, 0],
    rightKnee: [30, 0, 0],
  },
  跑步: {
    body: [15, 0, 0],
    leftHip: [-65, 0, 0],
    rightHip: [40, 0, 0],
    rightKnee: [90, 0, 0],
    leftElbow: [-90, 0, 0],
    rightElbow: [-90, 0, 0],
    leftShoulder: [50, 0, 0],
    rightShoulder: [-60, 0, 0],
  },
  坐姿: {
    leftHip: [-90, 0, 0],
    rightHip: [-90, 0, 0],
    leftKnee: [90, 0, 0],
    rightKnee: [90, 0, 0],
  },
  蹲下: {
    body: [25, 0, 0],
    leftHip: [-100, 0, -10],
    rightHip: [-100, 0, 10],
    leftKnee: [130, 0, 0],
    rightKnee: [130, 0, 0],
  },
  单膝跪: { leftHip: [-90, 0, 0], leftKnee: [90, 0, 0], rightKnee: [90, 0, 0] },
  双膝跪: { leftKnee: [90, 0, 0], rightKnee: [90, 0, 0] },
  叉腰: {
    leftShoulder: [0, 0, -30],
    rightShoulder: [0, 0, 30],
    leftElbow: [0, 0, 75],
    rightElbow: [0, 0, -75],
  },
  倚靠: { body: [0, 0, 15], leftKnee: [25, 0, 0] },
  鞠躬: { body: [45, 0, 0], head: [20, 0, 0] },
  思考: {
    rightShoulder: [-50, 0, 10],
    rightElbow: [-110, 0, 0],
    head: [10, -15, 0],
  },
  格斗: {
    leftShoulder: [-50, 0, -20],
    rightShoulder: [-50, 0, 20],
    leftElbow: [-100, 0, 0],
    rightElbow: [-100, 0, 0],
    leftHip: [-25, 0, -10],
    rightKnee: [20, 0, 0],
  },
  踢球: {
    leftHip: [-90, 0, 0],
    rightShoulder: [0, 0, 50],
    leftShoulder: [0, 0, -50],
  },
  投掷: {
    rightShoulder: [-120, 20, 30],
    rightElbow: [-70, 0, 0],
    torso: [0, -30, 0],
  },
  推进: {
    body: [20, 0, 0],
    leftShoulder: [-80, 0, 0],
    rightShoulder: [-80, 0, 0],
  },
  招手: { rightShoulder: [0, 0, 140], rightElbow: [0, 0, -50] },
  伸手: { rightShoulder: [-90, 0, 0] },
  抱臂: {
    leftShoulder: [-35, 0, -20],
    rightShoulder: [-35, 0, 20],
    leftElbow: [-80, 0, 90],
    rightElbow: [-80, 0, -90],
  },
  看手机: {
    head: [25, 0, 0],
    rightShoulder: [-35, 0, 0],
    rightElbow: [-95, 0, 0],
  },
};
