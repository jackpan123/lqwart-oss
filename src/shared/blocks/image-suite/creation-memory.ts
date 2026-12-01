/**
 *   formByTool  每工具一份**语义快照**(prompt/档位/参考图/上传位…),刷新、
 *               关标签页、跨天回来都不丢;
 *   modelByTool 每工具记住上次用的模型,mode tab 切换时恢复目标面的记忆模型
 *
 * 存储形状刻意**不绑 field 下标**:workbench 的运行时表单值按 field index
 * 存(Record<number,…>),字段顺序一改持久化数据就串位——快照层改为按
 * 「同 kind 字段的出现序」存数组(uploads/segments/…),由 workbench 的
 * hydrate/snapshot 两个方向做映射。只对「同类字段之间调换顺序」脆弱,
 * 且 _v 版本号兜底:结构升级时旧快照整体丢弃,绝不半解释。
 *
 * client-safe:纯 localStorage,无 db/服务端依赖;所有读写都吞异常
 * (隐私模式/配额满/坏 JSON 一律当「没有记忆」,绝不因记忆坏掉炸工作台)。
 */

export type ToolFormSnapshot = {
  _v: typeof SNAPSHOT_VERSION;
  prompt?: string;
  aspect?: string;
  /**
   * Output 卡的 Auto 比例开关(与 aspect 互斥)。可选:老快照没有此字段,
   * 恢复端只在 boolean 时应用 —— 缺省保持运行时初始值,不做猜测。
   */
  autoAspect?: boolean;
  resolution?: string;
  quality?: string;
  outputFormat?: string;
  autoPolish?: boolean;
  count?: number;
  /** 参考图(visualReferences);消费方按当前模型的 refImagesMax 裁剪 */
  refs?: string[];
  /** 按 upload 字段出现序;null = 该槽为空 */
  uploads?: (string | null)[];
  /** 按 segmented 字段出现序 */
  segments?: (string | undefined)[];
  /** 按 slider 字段出现序 */
  sliders?: (number | undefined)[];
  /** 按 checkbox 字段出现序 */
  checks?: (boolean | undefined)[];
  preset?: string;
};

type CreationMemory = {
  v: typeof SNAPSHOT_VERSION;
  modelByTool: Record<string, string>;
  formByTool: Record<string, ToolFormSnapshot>;
};

const SNAPSHOT_VERSION = 1 as const;
const STORAGE_KEY = 'lqwart:creation-memory';

// 必须是工厂而非共享常量:save* 会原地改写返回对象,单例会被污染
// (「无记忆」读取从此返回脏值——单测「版本作废」抓过这个形态)。
const emptyMemory = (): CreationMemory => ({
  v: SNAPSHOT_VERSION,
  modelByTool: {},
  formByTool: {},
});

function readMemory(): CreationMemory {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyMemory();
    const parsed = JSON.parse(raw) as CreationMemory;
    if (parsed?.v !== SNAPSHOT_VERSION) return emptyMemory(); // 结构升级:旧数据整体作废
    return {
      v: SNAPSHOT_VERSION,
      modelByTool: parsed.modelByTool ?? {},
      formByTool: parsed.formByTool ?? {},
    };
  } catch {
    return emptyMemory();
  }
}

function writeMemory(memory: CreationMemory) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
  } catch {
    // 配额满/隐私模式:静默放弃,记忆是增强不是依赖。
  }
}

export function loadToolForm(toolSlug: string): ToolFormSnapshot | null {
  const snapshot = readMemory().formByTool[toolSlug];
  return snapshot && snapshot._v === SNAPSHOT_VERSION ? snapshot : null;
}

export function saveToolForm(
  toolSlug: string,
  snapshot: Omit<ToolFormSnapshot, '_v'>
) {
  const memory = readMemory();
  memory.formByTool[toolSlug] = { ...snapshot, _v: SNAPSHOT_VERSION };
  writeMemory(memory);
}

export function loadToolModel(toolSlug: string): string | null {
  return readMemory().modelByTool[toolSlug] ?? null;
}

/**
 * Create Image 的记忆模型同步写一份 cookie(LQW-257),值是模型的 **routeSlug**:
 * 服务端壳页 /suite/create-image 读它直接一跳 redirect 到记忆模型段,不再
 * 「裸路由 → 默认段 → 客户端再改写」两步走。localStorage 服务端读不到,
 * 所以只有这一份 cookie;校验(在不在目录 / 下架 / 买不买得起)归服务端
 * (landing-model.ts 的 pickRememberedLandingModel),这里只管写。
 */
export const CREATE_IMAGE_MODEL_COOKIE = 'lqwart_cim_model';
const CREATE_IMAGE_TOOL_SLUG = 'create-image';
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

function writeCreateImageModelCookie(routeSlug: string) {
  try {
    if (typeof document === 'undefined') return;
    document.cookie = `${CREATE_IMAGE_MODEL_COOKIE}=${encodeURIComponent(
      routeSlug
    )}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax`;
  } catch {
    // cookie 被禁:服务端落默认段,客户端记忆恢复兜底,与引入前一致。
  }
}

/**
 * 浏览器里是否已有落地 cookie(LQW-270)。有 cookie = 服务端壳页已按记忆
 * 跳过段,客户端挂载期的记忆恢复不该再改写显式段(那是「只有 localStorage」
 * 老用户的兜底)。
 */
export function hasCreateImageModelCookie(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    return document.cookie.split(';').some((part) => {
      const [name, ...rest] = part.trim().split('=');
      return name === CREATE_IMAGE_MODEL_COOKIE && rest.join('=') !== '';
    });
  } catch {
    return false;
  }
}

/**
 * @param routeSlug 该模型的 URL 段(create-image 才用:同步写落地 cookie)。
 *   记忆没变也照写 cookie —— 只有 localStorage、还没有 cookie 的老用户
 *   下一次进工作台就补上。
 */
export function saveToolModel(
  toolSlug: string,
  modelSlug: string,
  routeSlug?: string
) {
  if (toolSlug === CREATE_IMAGE_TOOL_SLUG && routeSlug) {
    writeCreateImageModelCookie(routeSlug);
  }
  const memory = readMemory();
  if (memory.modelByTool[toolSlug] === modelSlug) return;
  memory.modelByTool[toolSlug] = modelSlug;
  writeMemory(memory);
}

/* ------------------------------------------------------------------ *
 * 视频工作台的草稿
 *
 * 视频面板的运行时状态按字段下标存(uploads/frames/prompts/panelValues…),
 * 字段表随模型与 mode tab 整表替换 —— 所以草稿不存下标,存**提交体形状**
 * (generate() 拼出来的那个对象:prompt / imageUrls / duration / resolution /
 * aspectRatio / generateAudio / toolParams …),回灌走面板已有的
 * formDataCache 同构:刷新、切模式 tab、Recreate 回来,填过的东西还在。
 *
 * 与图片面的 formByTool 分开存:形状不同,版本号也各自演进。
 * ------------------------------------------------------------------ */

export type VideoToolDraft = {
  _v: typeof VIDEO_DRAFT_VERSION;
  savedAt: number;
  /** 本面上次用的池模型 slug(父条;Mode 卡第二档在 input.toolParams.videoMode 里)。 */
  modelSlug?: string;
  /** mode tab(有 modeTabs 的面)。 */
  mode?: string;
  count?: number;
  /** 相机运动芯片的 id(提交时才拼进 prompt,草稿里分开存)。 */
  cameraMove?: string | null;
  /** 提交体形状(见头注)。 */
  input: Record<string, unknown>;
  /**
   * 「模型:模式」存):键 = 池模型 slug,值 = 参数名 → 值(duration /
   * resolution / aspectRatio / generateAudio,加工具声明的 modelScopedParams)。
   * 只记用户动过的位,没动过的由字段声明给默认。可选追加:老草稿没有此字段,
   * 照常能读 —— 不提 VIDEO_DRAFT_VERSION。
   */
  byModel?: Record<string, Record<string, string | number | boolean>>;
};

type VideoDraftMemory = {
  v: typeof VIDEO_DRAFT_VERSION;
  byTool: Record<string, VideoToolDraft>;
};

const VIDEO_DRAFT_VERSION = 1 as const;
const VIDEO_DRAFT_KEY = 'lqwart:video-draft';

function readVideoDrafts(): VideoDraftMemory {
  try {
    const raw = window.localStorage.getItem(VIDEO_DRAFT_KEY);
    if (!raw) return { v: VIDEO_DRAFT_VERSION, byTool: {} };
    const parsed = JSON.parse(raw) as VideoDraftMemory;
    if (parsed?.v !== VIDEO_DRAFT_VERSION) {
      return { v: VIDEO_DRAFT_VERSION, byTool: {} };
    }
    return { v: VIDEO_DRAFT_VERSION, byTool: parsed.byTool ?? {} };
  } catch {
    return { v: VIDEO_DRAFT_VERSION, byTool: {} };
  }
}

export function loadVideoDraft(toolSlug: string): VideoToolDraft | null {
  const draft = readVideoDrafts().byTool[toolSlug];
  if (
    !draft ||
    draft._v !== VIDEO_DRAFT_VERSION ||
    !draft.input ||
    typeof draft.input !== 'object'
  ) {
    return null;
  }
  // byModel 坏形状(手改 / 旧版本写歪)只丢这一位,草稿其余照常。
  const byModel =
    draft.byModel &&
    typeof draft.byModel === 'object' &&
    !Array.isArray(draft.byModel)
      ? draft.byModel
      : undefined;
  return { ...draft, byModel };
}

export function saveVideoDraft(
  toolSlug: string,
  draft: Omit<VideoToolDraft, '_v' | 'savedAt'>
) {
  try {
    const memory = readVideoDrafts();
    memory.byTool[toolSlug] = {
      ...draft,
      _v: VIDEO_DRAFT_VERSION,
      savedAt: Date.now(),
    };
    window.localStorage.setItem(VIDEO_DRAFT_KEY, JSON.stringify(memory));
  } catch {
    // 配额满/隐私模式:静默放弃,草稿是增强不是依赖。
  }
}
