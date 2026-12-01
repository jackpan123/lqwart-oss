/**
 * job.input(一段 JSON 文本)→ 产品面元信息。零 import 纯函数。
 *
 * 和 image-dimensions.ts 同一条纪律:executor(esbuild → Cloud Run)、Next 侧、
 * 回填脚本三方共用,所以**永不 import 任何东西**,连 type import 也不许 ——
 * 三条构建链上各解析一次依赖树,坏了只会在部署时才现形。
 * tests/lib/asset-meta.test.ts 有机器断言钉死这条。
 *
 * 这里解析的是 `job.input`:受理面 jobs.ts:20 把它声明成 z.unknown(),
 * 即**零校验**,accept.ts:186 之后全仓再无 UPDATE。所以这个文件面对的是
 * 「任意用户可控 JSON」,每个取值点都要按敌意输入写。
 */

/** prompt 之类长文本的默认上限。 */
const DEFAULT_TEXT_MAX = 8000;

/** tool_slug / model_slug 的上限,与 §4.3 upsertAssetMeta 的调用侧同值。 */
const SLUG_MAX = 128;

/**
 * 参考图的两条上限。job.input 无校验,一个脚本化提交能塞进任意多条 URL,
 * 而 input_refs 是一列 text —— 撑大它会拖慢**每一次**详情读取。
 */
const MAX_INPUT_REFS = 32;
const MAX_REF_URL_LENGTH = 2048;

/**
 * 允许「已知无参考图」这一结论的工具白名单。
 *
 * 为什么要白名单而不是「visualReferences 为空就是 []」:workbench.tsx 的
 * uploads(逐 field 的源图)**从来没进过 job.input**(:184-196 的提交体只带
 * prompt/aspectRatio/visualReferences 等),所以对图生图类工具,input 里没有
 * 参考图**不等于**这次生成没用参考图。把「不知道」说成「没有」,详情弹层
 * 会理直气壮地不渲染 REFERENCES 区块,而用户明明传了图。
 * 只有纯 t2i 工具本来就没有源图槽位,空才真的是空。
 */
const TEXT_ONLY_TOOLS = new Set(['create-image', 'text-to-image']);

/**
 * 落库前净化文本。
 *
 * 去 NUL 是这个函数存在的首要理由:PG 的 text 列拒收 0x00(报 22021),而
 * 一条语句报错后整个事务进入 aborted 态,后续语句一律 25P02 —— 外面的
 * try/catch 救不回来,整个 persist 连同 job_attempt 的 SUCCEEDED 一起回滚。
 * 这个 NUL 是真能进来的:job.input 零校验,accept.ts:167 的 JSON.stringify
 * 把它转义成六个字符的 \u0000 安全存下,parsePrompt 的 JSON.parse 又把它
 * 还原成真 NUL,而本轮是第一条把这个还原值写进 text 列的路径。
 *
 * 空白串一律收敛成 null:读面上 null 与 '' 是两种东西(详情弹层对 null 显示
 * "No prompt recorded",对 '' 只会显示一片空白),而「全是空格的 prompt」
 * 语义上就是没有。
 */
export function sanitizeText(
  value: string | null | undefined,
  max = DEFAULT_TEXT_MAX
): string | null {
  // 入参声明是 string | null,但上游是 z.unknown() 解出来的值,
  // 递个 undefined / 数字过来不该炸,一律当「没有」。
  if (typeof value !== 'string') return null;
  if (!Number.isInteger(max) || max <= 0) return null;

  const trimmed = value.replace(/\x00/g, '').trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length <= max) return trimmed;

  let cut = trimmed.slice(0, max);
  // slice 按 UTF-16 码元切,正好切在代理对中间会留下一个孤立高位代理。
  // node-postgres 不会报错,它把孤立代理编成 U+FFFD 存进去 —— 一个静默的
  // 坏字符,用户复制 prompt 时会一路带出去。宁可少一个 emoji。
  const lastCode = cut.charCodeAt(cut.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) cut = cut.slice(0, -1);

  const out = cut.trimEnd();
  return out.length === 0 ? null : out;
}

/**
 * JSON 文本 → 普通对象。'null' / '"x"' / '[1,2]' 都能 JSON.parse 成功但都不是
 * 对象,直接 `.tool` 会在 null 上抛 TypeError —— 而这条路径跑在 persist 事务里。
 */
function parseInputObject(inputJson: string): Record<string, unknown> | null {
  if (typeof inputJson !== 'string' || inputJson.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(inputJson);
    if (parsed === null || typeof parsed !== 'object') return null;
    if (Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * 取工具 slug。**只取 input.tool,不拿 capability 兜底**。
 *
 * capability 的值形如 `image.t2i`,是内核语义。把它混进 tool_slug 会在
 * Filters 的 Tool 下拉里造出第三套命名空间 —— 与 data.ts 的工具 slug、
 * 缺席时回 null(= 这条产物没有工具归属),比编一个更诚实。
 */
export function parseToolSlug(inputJson: string): string | null {
  const input = parseInputObject(inputJson);
  if (input === null) return null;
  const tool = input.tool;
  return sanitizeText(typeof tool === 'string' ? tool : null, SLUG_MAX);
}

/**
 * 取一个「可能是数组、可能是单值」的字段里的 http(s) 绝对地址,保序。
 *
 * 只收 http(s):data: / blob: 是一次性的会话内引用,存进去既点不开,又能把
 * 一列 text 撑成几 MB(base64 图直接内联在 URL 里)。相对路径同理丢弃 ——
 * 详情端点要拿它去比对 NEXT_PUBLIC_MEDIA_BASE_URL 前缀,相对路径无从比对。
 */
function collectUrls(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const url = item.trim();
    if (url.length === 0 || url.length > MAX_REF_URL_LENGTH) continue;
    if (!/^https?:\/\//i.test(url)) continue;
    out.push(url);
  }
  return out;
}

/** 保序去重并封顶。首次出现的位置即最终顺序 —— 详情弹层按数组序渲染缩略图。 */
function dedupeUrls(urls: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const url of urls) {
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(url);
    if (out.length >= MAX_INPUT_REFS) break;
  }
  return out;
}

/**
 * 取本次生成用到的参考图 URL。
 *
 * 三态,**不许合并**:
 *   - `null` = 无从得知 → 详情弹层整块隐藏 REFERENCES;
 *   - `[]`   = 已知无参考图 → 同样隐藏,但语义不同(见 TEXT_ONLY_TOOLS 注释);
 *   - 非空数组 = 按序渲染。
 *
 * 判定顺序:主图字段(image_urls / imageUrls / image_url / imageUrl)有货就以它
 * 打头、再追加 visualReferences;否则只有纯 t2i 工具才敢下「没有」这个结论。
 *
 * snake/camel 双认 + 单数折成数组这套方言处理,与 engine.ts:276-304 的
 * 元信息却说这次没用参考图」的错位,而两边都不会报错。
 */
export function parseInputRefs(inputJson: string): string[] | null {
  const input = parseInputObject(inputJson);
  if (input === null) return null;

  const list = input.image_urls ?? input.imageUrls;
  const single = input.image_url ?? input.imageUrl;
  const primary = Array.isArray(list) ? collectUrls(list) : collectUrls(single);
  const visual = collectUrls(input.visualReferences ?? input.visual_references);
  const params = input.toolParams;
  const referenceImages = collectUrls(
    params && typeof params === 'object' && !Array.isArray(params)
      ? (params as Record<string, unknown>).referenceImageUrls
      : undefined
  );

  // 注意判据是「解出了至少一条可用 URL」,不是「键存在」:`imageUrls: []` 与
  // 键缺席携带的信息量完全一样,而对图生图工具那个信息量不足以说「没有」。
  if (primary.length > 0 || referenceImages.length > 0) {
    return dedupeUrls([...primary, ...visual, ...referenceImages]);
  }

  const tool = typeof input.tool === 'string' ? input.tool.trim() : '';
  if (TEXT_ONLY_TOOLS.has(tool)) return dedupeUrls(visual);

  return null;
}
