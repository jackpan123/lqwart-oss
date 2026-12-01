/**
 * 「创作面」记忆:底部坞 Tools 药丸与顶部域分段导航的去处都从这里读。
 *
 * 切来切去只是改状态 + 浅改 URL,所以:
 *
 * - **Tools 药丸**(`openTools`):`"creation"===surface || openCreationTab(
 *   nw.has(activeTab) ? activeTab : "video")` —— 回到切走前所在的域;
 *   若那个域在本次会话里从面板打开过工具(`lastTool[tab]`),连工具一起还原。
 *   而**冷加载** /suite/chat 直接点 Tools → `/suite/video`(默认域)。
 * - **域分段**(`openCreationTab`):`("image"|"video"|"audio") && lastTool[tab]`
 *   Create Image 卡,再点 Video → /suite/video,再点 Image → **回到 create-image**。
 *
 * ## 我们的对应
 *
 * 我们的聊天页与创作页是不同路由,没有那个 surface 状态,拿 sessionStorage
 * 顶上:创作页挂载时把自己的路径记下来(整体一份 + 按域一份),聊天页的
 * Tools 与分段导航按键读。
 *
 *   (zustand 内存态,`creation-store` 的持久化里没有 tab/tool);sessionStorage
 *   的寿命是「这个标签页」,与之最接近,又能扛住 /suite/* 里那些整页跳转
 *   (不少入口仍是 <a>,纯内存变量一跳就丢)。
 * - 写入方只有 `SuiteDock`(非 chat 态):它渲染在每一个创作面上,再加一处
 *   写入点等于两份真相。
 * - 只记 pathname 不记查询串:`?tab=` `?model=` 这类状态各面板自己会从路由
 *   段还原,记了反而把过期的筛选带回去。
 */

export const SUITE_DOMAINS = [
  'video',
  'image',
  'audio',
  'character',
  'world',
] as const;

export type SuiteDomain = (typeof SUITE_DOMAINS)[number];

export const DEFAULT_TOOLS_PATH = '/suite/video';

const TOOL_MEMORY_DOMAINS: ReadonlySet<SuiteDomain> = new Set([
  'video',
  'image',
  'audio',
]);

const LAST_SURFACE_KEY = 'lqwart:suite:last-creation-path';
const lastToolKey = (domain: SuiteDomain) => `lqwart:suite:last-tool:${domain}`;

export const domainHubPath = (domain: SuiteDomain) => `/suite/${domain}`;

const read = (key: string): string | null => {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    // 隐私模式 / 禁用存储时 getItem 会抛;记忆是锦上添花,没有就走默认。
    return null;
  }
};

const write = (key: string, value: string) => {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    /* 同上:写不进去就当没这份记忆。 */
  }
};

/** 只认我们自己的 /suite/* 路径 —— 存储可被同源脚本改写,读出来的东西不做去处。 */
const isSuitePath = (value: string | null): value is string =>
  typeof value === 'string' && /^\/suite\/[A-Za-z0-9/_-]*$/.test(value);

/**
 * 创作面挂载时调用:记「最近一个创作面」+ 按域记「最近用的工具」。
 *
 * 域 hub 本身(`/suite/video` 等)不当工具记 —— 它就是默认去处,记了没意义,
 */
export function rememberCreationSurface(domain: SuiteDomain, pathname: string) {
  if (!isSuitePath(pathname)) return;
  write(LAST_SURFACE_KEY, pathname);
  if (!TOOL_MEMORY_DOMAINS.has(domain)) return;
  if (pathname === domainHubPath(domain)) return;
  write(lastToolKey(domain), pathname);
}

/** Tools 药丸的去处:最近一个创作面,没有就默认域。 */
export function resolveToolsPath(): string {
  const stored = read(LAST_SURFACE_KEY);
  return isSuitePath(stored) ? stored : DEFAULT_TOOLS_PATH;
}

/** 域分段的去处:该域最近用的工具(仅 video/image/audio),没有就域 hub。 */
export function resolveDomainPath(domain: SuiteDomain): string {
  if (!TOOL_MEMORY_DOMAINS.has(domain)) return domainHubPath(domain);
  const stored = read(lastToolKey(domain));
  return isSuitePath(stored) ? stored : domainHubPath(domain);
}
