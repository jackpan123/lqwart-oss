/**
 * 跨工具面带参跳转(handoff)。
 *
 * 资产卡 `Use ⌄` / 详情弹层动作列要把「这张图 + 可选的生成参数」带进目标
 * 点 Recreate 后整张表单被回填。ImageHistoryDialog 的 onPick 只是单个工作台
 * 内部的 state,跨页需要一条独立通道。
 *
 * 选 sessionStorage 而不是 URL query:Recreate 的完整参数(含多张参考图
 * URL)塞 query 会顶到长度上限还把地址栏弄成乱码;sessionStorage 同 tab
 * 可靠、消费即删(刷新/回退不重复填表)、不进历史记录。代价是新 tab 打开
 */

export interface SuiteHandoff {
  /** 目标工具面(toolSlug);消费方校验对得上才吃。 */
  tool: string;
  /** 可复用角色的稳定 id;refs/subject 保留为当前工具的即时回填。 */
  characterId?: string;
  /** 源图(被加工主体)→ 目标面的 upload 槽 / edit-image 画布。 */
  source?: string;
  /** 参考图(风格参考)→ create-image 的 reference 区。 */
  refs?: string[];
  /**
   * 主体人像(Character 的主图)→ 视频面的角色槽(lip-sync「Choose who
   * talks」/ motion-sync「Character to animate」,即 art==='character' 的
   * pickerUpload)。与 `source` 分开:source 的语义是「被加工的视频/图」,
   * 会命中 video 槽;角色主图灌进 video 槽会被当成待改的视频素材。
   */
  subject?: string;
  /** 来源角色名(Use ⌄ → Character 系工具带过来,用于展示/提示)。 */
  characterName?: string;
  prompt?: string;
  // —— Recreate / 模板套用的整表回填(全部可选,消费方按自身能力集夹取)——
  aspectRatio?: string;
  /** '1k' | '2k' | '4k'(提交体词表,消费方转 UI 档位)。 */
  resolutionTier?: string;
  quality?: string;
  outputFormat?: string;
  imageCount?: number;
  autoPolish?: boolean;
  /** 指定模型(registry canonicalModelId);消费方校验在池才吃。 */
  canonicalModelId?: string;
  /**
   * Create Image 的 Mode / Format 组合(LQW-56,model-decor 的 variants 词表,
   * 如 recraft 的 `quality` + `vector`、wan 的 `pro`)。Recreate 一张影子条出的
   * 图时由影子 id 反解得出;消费方按当前模型声明夹取,不合法落默认。
   */
  mode?: string;
  format?: string;
  // —— 视频面(Templates Recreate,2026-08-21)——
  /** 起止帧(Frame to Video 的 frameSlots)。 */
  frames?: { start?: string; end?: string };
  /**
   * 视频面参数回填。消费方按字段 kind 落位(modelDuration / modelResolution /
   * modelAspect 的 panelValues、音轨 switchRow、motion-sync 的 Video Mode 节、
   * relight/replace-background 的画廊预设、vfx 的遮罩与 Target Look);
   * 本面没有的字段一律跳过。
   */
  video?: {
    duration?: number;
    resolution?: string;
    aspectRatio?: string;
    generateAudio?: boolean;
    /** motion-sync 的 Video Mode(standard|pro)。 */
    mode?: string;
    /** relight / replace-background 画廊预设 id(与 video-presets 的 item.id 同词表)。 */
    presetId?: string;
    /** vfx 遮罩图(maskPicker)。 */
    maskUrl?: string;
    /** vfx Target Look 参考图(targetLook 上传位)。 */
    targetLook?: string;
  };
  /** 跳转后右栏停在哪个视图:Recreate 跳模型页后 Templates 保持打开(spec §5.4)。 */
  view?: 'templates';
  /**
   * **自己的真池**里找得到才切(replaceState 换段),找不到静默留默认模型 ——
   * 客户端不猜 t2v/i2v 车道与上下架,跨面一律跳裸路由再由目标面选模型。
   */
  modelRouteSlug?: string;
}

const KEY = 'suite:handoff';
/** 超过这个岁数的 handoff 一律不吃:防「昨天残留的参数今天突然填进表单」。 */
const MAX_AGE_MS = 5 * 60_000;

interface StoredHandoff extends SuiteHandoff {
  at: number;
}

/**
 * stash 后广播:目标面板已挂载(同页流转)时据此再收一次包裹。事件可取消 ——
 * 面板就地收下后 preventDefault,stashHandoff 据此返回 true,调用方不必(也
 * 不该)再导航:导航到父条路由段会让 Next 重挂整棵工作台(整页加载后 App
 * Router 的树还停在初始段时必发生),重挂后包裹已被收走,Mode / Format 之类
 * 的组合就被冲回默认(LQW-210 二次)。
 */
export const HANDOFF_EVENT = 'suite:handoff';

/** 返回 true = 已挂载的面板就地收下了这份包裹(调用方跳过导航)。 */
export function stashHandoff(handoff: SuiteHandoff): boolean {
  try {
    const stored: StoredHandoff = { ...handoff, at: Date.now() };
    sessionStorage.setItem(KEY, JSON.stringify(stored));
    // dispatchEvent 在被 preventDefault 时返回 false。
    return !window.dispatchEvent(new Event(HANDOFF_EVENT, { cancelable: true }));
  } catch {
    // 私密模式等场景 sessionStorage 可能抛;跳转照走,只是过去后表单为空。
    return false;
  }
}

/**
 * 只读窥视:有没有一份发给 `tool`、未过期的包裹(不删,不动过期项)。
 * 给「挂载期模型记忆恢复」当闸用(LQW-270):带参进场时记忆不该盖掉包裹
 * 指定的模型;同帧后面的 takeHandoff 照常消费。
 */
export function peekHandoff(tool: string): SuiteHandoff | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as StoredHandoff;
    if (
      typeof stored !== 'object' ||
      stored === null ||
      typeof stored.at !== 'number' ||
      Date.now() - stored.at > MAX_AGE_MS ||
      stored.tool !== tool
    ) {
      return null;
    }
    const { at: _at, ...handoff } = stored;
    return handoff;
  } catch {
    return null;
  }
}

/**
 * 目标工作台 mount 时调用:tool 匹配则**消费**(取出即删),不匹配原样留着
 * (用户中途路过别的面不该把包裹弄丢)。过期的直接清掉。
 */
export function takeHandoff(tool: string): SuiteHandoff | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as StoredHandoff;
    if (
      typeof stored !== 'object' ||
      stored === null ||
      typeof stored.at !== 'number'
    ) {
      sessionStorage.removeItem(KEY);
      return null;
    }
    if (Date.now() - stored.at > MAX_AGE_MS) {
      sessionStorage.removeItem(KEY);
      return null;
    }
    if (stored.tool !== tool) return null;
    sessionStorage.removeItem(KEY);
    const { at: _at, ...handoff } = stored;
    return handoff;
  } catch {
    return null;
  }
}
