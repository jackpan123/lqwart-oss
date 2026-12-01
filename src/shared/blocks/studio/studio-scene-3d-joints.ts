import type { SceneObject3D } from '@/shared/contracts/director-scene-3d';

// UI semantics map onto local Euler rotations; left/right abduction is mirrored.
export const JOINT_CONTROLS = [
  {
    joint: 'body',
    name: '身体',
    controls: [
      ['前倾', 0, 1],
      ['转身', 1, 1],
      ['侧倾', 2, 1],
    ],
  },
  {
    joint: 'torso',
    name: '躯干',
    controls: [
      ['前倾', 0, 1],
      ['扭转', 1, 1],
      ['侧倾', 2, 1],
    ],
  },
  {
    joint: 'head',
    name: '头部',
    controls: [
      ['点头', 0, 1],
      ['转头', 1, 1],
      ['歪头', 2, 1],
    ],
  },
  {
    joint: 'leftShoulder',
    name: '左肩',
    controls: [
      ['前举', 0, -1],
      ['外展', 2, -1],
      ['扭转', 1, 1],
    ],
  },
  {
    joint: 'rightShoulder',
    name: '右肩',
    controls: [
      ['前举', 0, -1],
      ['外展', 2, 1],
      ['扭转', 1, 1],
    ],
  },
  { joint: 'leftElbow', name: '左肘', controls: [['弯曲', 0, -1]] },
  { joint: 'rightElbow', name: '右肘', controls: [['弯曲', 0, -1]] },
  {
    joint: 'leftHip',
    name: '左髋',
    controls: [
      ['前抬', 0, -1],
      ['外展', 2, -1],
      ['扭转', 1, 1],
    ],
  },
  {
    joint: 'rightHip',
    name: '右髋',
    controls: [
      ['前抬', 0, -1],
      ['外展', 2, 1],
      ['扭转', 1, 1],
    ],
  },
  { joint: 'leftKnee', name: '左膝', controls: [['弯曲', 0, 1]] },
  { joint: 'rightKnee', name: '右膝', controls: [['弯曲', 0, 1]] },
] as const;
export function changeJoint(
  pose: SceneObject3D['pose'],
  joint: string,
  axis: number,
  sign: number,
  value: number
) {
  const angles: [number, number, number] = [...(pose?.[joint] ?? [0, 0, 0])];
  angles[axis] = value * sign;
  return { ...pose, [joint]: angles };
}
