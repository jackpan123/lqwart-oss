export const DEFAULT_SHORTCUTS = {
  select: 'v',
  inputReference: '@',
  inputNewline: 'Enter',
  inputSend: 'Mod+Enter',
  videoTrim: '',
  videoSplit: '',
  videoAudio: '',
  videoFrame: '',
  selectAll: 'Mod+a',
  copy: 'Mod+c',
  paste: 'Mod+v',
  undo: 'Mod+z',
  redo: 'Mod+Shift+z',
  temporaryHand: 'Space',
  minimap: '',
  zoom50: '',
  zoom200: '',
  group: '',
  ungroup: '',
  expandGroup: '',
  collapseGroup: '',
  groupColor: '',
  nextGroupColor: '',
  white: '',
  pink: '',
  yellow: '',
  purple: '',
  red: '',
  blue: '',
  green: '',
  cyan: '',
  hand: 'Space',
  duplicate: 'Mod+d',
  remove: 'Delete',
  fit: 'f',
  zoomIn: 'Mod+=',
  zoomOut: 'Mod+-',
  actualSize: 'Mod+0',
  image: '',
  video: '',
  audio: '',
  text: '',
  draw: '',
  scene3d: '',
};
export type ShortcutAction = keyof typeof DEFAULT_SHORTCUTS;
export type CanvasShortcuts = Record<ShortcutAction, string>;
export function shortcutChord(
  event: Pick<
    KeyboardEvent,
    'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
  >
) {
  if (
    ['Control', 'Meta', 'Alt', 'Shift', 'Dead', 'Unidentified'].includes(
      event.key
    )
  )
    return '';
  const key =
    event.key === ' '
      ? 'Space'
      : event.key.length === 1
        ? event.key.toLowerCase()
        : event.key;
  return `${event.metaKey || event.ctrlKey ? 'Mod+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${key}`;
}
export function shortcutAction(
  event: KeyboardEvent,
  bindings: CanvasShortcuts
): ShortcutAction | undefined {
  if (event.isComposing || event.repeat) return;
  const key = shortcutChord(event);
  const exact = (Object.entries(bindings) as [ShortcutAction, string][]).find(
    ([, value]) => value && value === key
  )?.[0];
  if (exact) return exact;
  if (key === 'Mod+y' && bindings.redo === 'Mod+Shift+z') return 'redo';
  if (key === 'Backspace' && bindings.remove === 'Delete') return 'remove';
  if (key === 'Mod+Shift++' && bindings.zoomIn === 'Mod+=') return 'zoomIn';
}
export function shortcutLabel(chord: string) {
  return chord.replace('Mod', '⌘/Ctrl').replaceAll('+', ' + ');
}
export function parseShortcuts(saved: unknown): CanvasShortcuts {
  const result = { ...DEFAULT_SHORTCUTS };
  if (!saved || typeof saved !== 'object') return result;
  const allowed =
    /^(Mod\+)?(Alt\+)?(Shift\+)?([a-z0-9@=+\-]|Enter|Space|Delete|Backspace|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|F(?:[1-9]|1[0-2]))$/;
  for (const key of Object.keys(result) as ShortcutAction[]) {
    const value = (saved as Record<string, unknown>)[key];
    if (typeof value === 'string' && (value === '' || allowed.test(value)))
      result[key] = value;
  }
  const used = new Set<string>();
  for (const key of Object.keys(result) as ShortcutAction[]) {
    if (key === 'temporaryHand' && result[key] === result.hand) continue;
    if (result[key] && used.has(result[key])) result[key] = '';
    else used.add(result[key]);
  }
  return result;
}

export const SHORTCUT_GROUPS = {
  input: {
    inputReference: '引用资源',
    inputNewline: '换行',
    inputSend: '发送',
  },
  video: {
    videoTrim: '片段裁剪',
    videoSplit: '视频分割',
    videoAudio: '分离音频',
    videoFrame: '视频抽帧',
  },
  editing: {
    selectAll: '全选',
    copy: '复制',
    paste: '粘贴',
    duplicate: '创建副本',
    remove: '删除',
    undo: '撤销',
    redo: '重做',
    image: '创建图片节点',
    video: '创建视频节点',
    audio: '创建音频节点',
    text: '创建文本节点',
  },
  tools: {
    select: '选择工具',
    hand: '手型工具（短按）',
    temporaryHand: '临时平移（长按）',
    draw: '自由绘画',
    scene3d: '3D 导演台',
  },
  navigation: {
    fit: '适应画布',
    zoomIn: '放大',
    zoomOut: '缩小',
    minimap: '打开小地图',
    zoom50: '50%',
    actualSize: '100%',
    zoom200: '200%',
  },
  grouping: {
    group: '打组',
    ungroup: '解组',
    expandGroup: '展开分组',
    collapseGroup: '收起分组',
    groupColor: '打开颜色选择器',
    nextGroupColor: '切换到下一种颜色',
    white: '设为白色',
    pink: '设为粉色',
    yellow: '设为黄色',
    purple: '设为紫色',
    red: '设为红色',
    blue: '设为蓝色',
    green: '设为绿色',
    cyan: '设为青色',
  },
} as const;
export const GROUP_COLORS = {
  white: '#ffffff',
  pink: '#ec4899',
  yellow: '#eab308',
  purple: '#a855f7',
  red: '#ef4444',
  blue: '#3b82f6',
  green: '#22c55e',
  cyan: '#06b6d4',
};

/** Input actions are scoped to the composer; Shift/Alt+Enter stay newline aliases. */
export function inputShortcutAction(
  event: KeyboardEvent,
  bindings: CanvasShortcuts
) {
  if (event.isComposing || event.repeat) return;
  if (
    bindings.inputNewline === 'Enter' &&
    event.key === 'Enter' &&
    !event.metaKey &&
    !event.ctrlKey &&
    (event.shiftKey || event.altKey)
  )
    return 'inputNewline';
  const chord = shortcutChord(event);
  return (['inputReference', 'inputNewline', 'inputSend'] as const).find(
    (key) => bindings[key] && bindings[key] === chord
  );
}
