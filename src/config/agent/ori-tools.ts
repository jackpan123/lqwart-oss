import { isToolAvailable } from '@/config/tools/availability';
/**
 * Ori 能提议哪些生成 —— 工具知识库 + registry 投影(批④)。
 *
 * 分成两层是有意的:
 * - **哪些面能从聊天里发起**是产品决定,写在下面的 `ORI_TOOL_CATALOG` 里
 *   (连带「什么时候用它」——模型选错面比选错模型贵得多);
 * - **每个面有哪些模型**是数据,一律从 `getCreationForms()` 现算。上/下架与
 *   改价都是改 registry 不发版,在这里抄一份模型名单等于把 registry 白建:
 *   下架的模型会继续被 Ori 推荐,提交时 400,用户看到的是「它推荐了一个不
 *   存在的引擎」。
 *
 * 目录会拼进**每一次回合**的 system prompt,所以形态是「按工具分组的几行」
 * 而不是把注册表摊平:图像域一个面就挂三十多条模型,八个面全展开是几千
 * token 的常驻开销,回合越长越贵。
 *
 * ⚠️ **供给侧一个字都不许露。** 投影只吐 tool slug、canonical 模型 id 和我们
 * 自己的表单字段名 —— provider slug / provider_model_id / route id 都不进来:
 * 它们会随 system prompt 进模型上下文,再随模型的正文出现在用户屏幕上。
 *
 * ⚠️ 本文件的 import 链挂着 registry 投影(drizzle),**客户端组件不要 import**
 * (同 `@/config/tools` 的 index —— 纯拼键走 `creationFormId`)。
 */
import { getCreationForms, type CreationFormDef } from '@/config/tools';
import { TOOL_CATALOG, type ToolCatalogSection } from '@/config/tools/catalog';
import type { OriGenerationMediaType } from '@/shared/contracts/ori';

export interface OriToolInfo {
  /** = /suite 路由段 = formId 的第一段。 */
  tool: string;
  /** 人读的面名(卡片标题兜底、目录里给模型看的名字)。 */
  label: string;
  /**
   * 产物类型。**用契约里的四值枚举而不是裸 string**:确认卡的 payload 就是
   * 按它分流渲染的(图/视频/音频各一套追单格),写岔一个值 = 卡片渲染成
   * 另一种媒体的空壳。
   */
  mediaType: OriGenerationMediaType;
  /** 给模型看的选面判据(进 system prompt)。 */
  whenToUse: string;
}

/**
 * 聊天里能提议的面(**白名单**)。
 *
 * 白名单不是偷懒,是三条硬约束的交集:
 * 1. 面的主输入 Ori 拿得出来 —— 文字它自己写,图/音频只能来自这条会话里
 *    用户挂进来的附件。要遮罩、要视频源、要 pano 的面(vfx / lip-sync /
 *    create-3d-world …)在聊天里凑不齐入参,提议出来就是一张点了必失败的卡。
 * 2. 确认卡与追单格有对应的渲染形态(image / video / audio 三套)。world 域
 *    的产物要 3D 查看器,这一批不做 —— 宁可让 Ori 老实说「去 World 页面」,
 *    也不摆一张打开是空白的卡。
 * 3. 提交后是一次性产出,不需要多步编排(那是 Director 的活)。
 *
 * 上架新面 = 往这张表加一行 + 确认卡渲染端认得它的 mediaType;模型池不用动。
 */
const ALL_ORI_TOOL_CATALOG: OriToolInfo[] = [
  {
    tool: 'create-image',
    label: 'Create Image',
    mediaType: 'image',
    whenToUse:
      'Any still picture: a concept frame, a poster, a product shot, a character portrait. Pass imageUrls when the person attached a picture the result should follow (same face, same product, same palette) — that turns it into a reference-driven render instead of a blank-page one.',
  },
  {
    tool: 'edit-image',
    label: 'Edit Image',
    mediaType: 'image',
    whenToUse:
      'Change something inside a picture the person attached. imageUrls[0] is the picture being edited, editMode is "describe", and the prompt is the change itself ("swap the jacket for a red one"), not a description of the whole scene. Never use it to make a new picture from nothing.',
  },
  {
    tool: 'create-video',
    label: 'Text to Video',
    mediaType: 'video',
    whenToUse:
      'Create a moving shot from a prompt. For subject, product, scene or style references, choose a model listed under reference images and pass visualReferences in the required order. Refer to these images in the prompt as @Image1, @Image2, etc. This creates the final video directly; do not add a preliminary still-image generation unless the person requests it. Duration is in whole seconds.',
  },
  {
    tool: 'animate-video',
    label: 'Frame to Video',
    mediaType: 'video',
    whenToUse:
      'Animate an existing finished frame: imageUrls[0] becomes the actual first frame. Use create-video with visualReferences when attached images represent different subjects, products, scenes or styles to combine rather than a finished starting composition.',
  },
  {
    tool: 'create-voice-over',
    label: 'Voice-over',
    mediaType: 'audio',
    whenToUse:
      'Spoken lines. The prompt is the script read out word for word — write the actual words, never a description of them.',
  },
  {
    tool: 'create-music',
    label: 'Music',
    mediaType: 'audio',
    whenToUse:
      'An instrumental bed. The prompt describes genre, instrumentation, tempo and mood; there are no lyrics.',
  },
  {
    tool: 'create-sound-effect',
    label: 'Sound Effect',
    mediaType: 'audio',
    whenToUse:
      'One short non-musical sound — a door, rain on a window, a whoosh. Keep it to a single event.',
  },
];

export const ORI_TOOL_CATALOG = ALL_ORI_TOOL_CATALOG.filter(info => isToolAvailable(info.tool));

const TOOL_INFO_BY_SLUG: ReadonlyMap<string, OriToolInfo> = new Map(
  ORI_TOOL_CATALOG.map((info) => [info.tool, info])
);

/**
 * 白名单查表。**服务端的闸也是它**:模型编出来的面名(它见过 /suite 的其他
 * 页面)在这里查不到就提议不出去,不必指望 prompt 把它劝住。
 */
export function oriToolInfo(tool: string): OriToolInfo | null {
  return TOOL_INFO_BY_SLUG.get(tool) ?? null;
}

/* ------------------------------------------------------------------ */
/* 交接目录(批⑦):聊天里做不了的面,agent 用 open_tool 出一张交接卡      */
/* ------------------------------------------------------------------ */

export interface OriHandoffToolInfo {
  /** `/suite/{slug}` 里的工具段 = SuiteHandoff.tool(**不是** href 末段:
   *  image-upscale 的目录 href 带模型段)。 */
  tool: string;
  title: string;
  description: string;
  mediaType: OriGenerationMediaType;
  section: ToolCatalogSection['key'];
  href: string;
}

/**
 * 分区 → 交接卡的媒体类型。character 区的卡全是「拿角色去出图/出视频」的
 * 派生入口,产物按 image 算(视频派生卡的 href 落在 video 区的工具面,会被
 * 那一区先占掉 slug)。
 */
const SECTION_MEDIA_TYPE: Record<
  ToolCatalogSection['key'],
  OriGenerationMediaType
> = {
  video: 'video',
  image: 'image',
  audio: 'audio',
  world: 'world',
  character: 'image',
};

const suiteSlugFromHref = (href: string): string | null =>
  /^\/suite\/([^/?#]+)/.exec(href)?.[1] ?? null;

/**
 * 可交接的面 = `TOOL_CATALOG` 减 `ORI_TOOL_CATALOG`,**运行期算**而不是手抄
 * 一张表:目录页上/下一张卡、白名单上架一个面,这里自动跟着变 —— 手抄的话
 * 两处必然走散,模型会交接到一个不存在的页,或者把聊天里做得了的面往外推。
 * 同一 slug 只留第一张(character 区的派生卡与 video 区指同一面)。
 */
let handoffCache: OriHandoffToolInfo[] | null = null;

export function oriHandoffTools(): OriHandoffToolInfo[] {
  if (handoffCache) return handoffCache;
  const seen = new Set<string>();
  const out: OriHandoffToolInfo[] = [];
  for (const section of TOOL_CATALOG) {
    for (const card of section.cards) {
      const slug = suiteSlugFromHref(card.href);
      if (!slug || seen.has(slug) || TOOL_INFO_BY_SLUG.has(slug)) continue;
      seen.add(slug);
      out.push({
        tool: slug,
        title: card.title,
        description: card.description,
        mediaType: SECTION_MEDIA_TYPE[section.key],
        section: section.key,
        href: card.href,
      });
    }
  }
  handoffCache = out;
  return out;
}

/** 交接查表。**服务端的闸也是它**:模型编的 slug 查不到就交接不出去。 */
export function oriHandoffToolInfo(tool: string): OriHandoffToolInfo | null {
  return oriHandoffTools().find((info) => info.tool === tool) ?? null;
}

/**
 * `HANDOFF TOOLS` 段,拼在 GENERATION TOOLS 目录之后。一行一个 slug + 目录的
 * 那句描述(它就是「什么时候用」)。不列模型不列字段:交接卡不提交,页面
 * 自己会让人选。
 */
export function buildOriHandoffBlock(): string {
  const tools = oriHandoffTools();
  if (tools.length === 0) return '';
  return [
    'HANDOFF TOOLS — pages this chat cannot run itself. When the person wants one of these, call open_tool with its slug: a card opens that page with their prompt and pictures filled in. For a full multi-shot production (script, scenes, shots, timeline), call start_in_director instead. Never describe the sidebar or tell them to find a page — hand them the card.',
    ...tools.map(
      (info) =>
        `- ${info.tool} (${info.mediaType}) — ${info.title}: ${info.description}`
    ),
  ].join('\n');
}

/**
 * 不投影给模型的字段。
 *
 * - `tool`:由服务端按 formId 注入(模型填的值可能与它挑的面打架);
 * - `toolParams`:面级方言口袋。这一批不开给模型 —— 里面的键各面各义,
 *   模型编一个出来会一路透到供应端点,那是 422 终态而钱已经扣了;
 * - `autoModelPrompt` / `autoEnhancePrompt`:Auto 选模与 Auto Polish 的内部
 *   接线,由工作台自己填。Ori 的提示词是它自己写的,再让它开一道改写只会
 *   把已经定好的画面搅了;
 * - `upscale`:只属于 image-upscale 那一面(不在白名单里),别的面给了就是
 *   一包透传到端点的未知键。
 */
const HIDDEN_FIELDS = new Set([
  'tool',
  'toolParams',
  'autoModelPrompt',
  'autoEnhancePrompt',
  'upscale',
]);

/** 一个池最多列几条(池再长也不该把上下文吃光)。 */
const MODELS_PER_TOOL_MAX = 40;

/** 枚举字段最多列几个取值。 */
const ENUM_OPTIONS_MAX = 8;

/** zod 对象的字段表;`.superRefine()` 之后仍是 ZodObject(v4 实测),两条路都试。 */
function shapeOf(schema: unknown): Record<string, unknown> | null {
  const direct = (schema as { shape?: unknown })?.shape;
  if (direct && typeof direct === 'object') {
    return direct as Record<string, unknown>;
  }
  const def = (schema as { _zod?: { def?: { shape?: unknown } } })?._zod?.def;
  return def?.shape && typeof def.shape === 'object'
    ? (def.shape as Record<string, unknown>)
    : null;
}

interface FieldFacts {
  /** 外壳里没有 optional/default ⇒ 不给就 safeParse 不过。 */
  required: boolean;
  /** `z.never().optional()` —— 这个面**不收**这个键,给了就报错(音频域的 duration)。 */
  never: boolean;
  /** enum / literal 的取值(我们自己的词表,不是供给侧枚举)。 */
  options: string[];
}

/**
 * 解外壳看字段。
 *
 * 读的是 zod 内部形状(`_zod.def`)—— 与 `referenceImageSlotOf` 同一手法:
 * 表单是数据的派生物,字段清单只能从表单自己身上问,手抄一份必然与
 * image/video/audio 三个 forms 文件走散。升级 zod 若改了内部形状,这里
 * 退化成「字段全列成可选、不带取值」,不会把目录整块搞塌。
 */
function fieldFacts(field: unknown): FieldFacts {
  let def = (field as { _zod?: { def?: Record<string, unknown> } })?._zod?.def;
  let required = true;
  for (let hop = 0; def && hop < 8; hop += 1) {
    const type = typeof def.type === 'string' ? def.type : '';
    if (type === 'optional' || type === 'default' || type === 'prefault') {
      required = false;
    } else if (type === 'never') {
      return { required, never: true, options: [] };
    } else if (type === 'enum') {
      const entries = def.entries;
      return {
        required,
        never: false,
        options:
          entries && typeof entries === 'object'
            ? Object.keys(entries).slice(0, ENUM_OPTIONS_MAX)
            : [],
      };
    } else if (type === 'literal') {
      const values = def.values;
      return {
        required,
        never: false,
        options: Array.isArray(values)
          ? values.map(String).slice(0, ENUM_OPTIONS_MAX)
          : [],
      };
    } else if (type !== 'nullable' && type !== 'readonly' && type !== 'catch') {
      /* 到底了(string / number / array / record …)。 */
      return { required, never: false, options: [] };
    }
    const inner = (
      def as { innerType?: { _zod?: { def?: Record<string, unknown> } } }
    ).innerType;
    def = inner?._zod?.def;
  }
  return { required, never: false, options: [] };
}

interface FieldTally {
  required: boolean;
  options: string[];
  /** 有几张表单把它声明成 never(= 该模型不收)。 */
  refusedBy: number;
  /** 一共有几张表单声明了它。 */
  declaredBy: number;
}

/**
 * 一个面的输入字段行。
 *
 * 取**该面全部表单的并集**而不是第一张:同一个面的不同模型可以有不同的
 * 提交体(create-music 的 Quick Clip 与 Full Song 就是两条 capability、
 * 两套 schema)。并集里凡是「有的模型收、有的模型不收」的键都标出来,
 * 免得模型以为它到处能用。
 */
function fieldLine(forms: readonly CreationFormDef[]): string {
  const tally = new Map<string, FieldTally>();
  for (const form of forms) {
    const shape = shapeOf(form.inputSchema);
    if (!shape) continue;
    for (const [name, field] of Object.entries(shape)) {
      if (HIDDEN_FIELDS.has(name)) continue;
      const facts = fieldFacts(field);
      const acc = tally.get(name) ?? {
        required: false,
        options: [],
        refusedBy: 0,
        declaredBy: 0,
      };
      acc.declaredBy += 1;
      if (facts.never) {
        acc.refusedBy += 1;
      } else {
        /* 只要有一张表单要求它,就标成必填 —— 多给一个键在别处无害,
           少给一个键是提交必挂。 */
        if (facts.required) acc.required = true;
        if (facts.options.length > 0 && acc.options.length === 0) {
          acc.options = facts.options;
        }
      }
      tally.set(name, acc);
    }
  }

  const parts: string[] = [];
  for (const [name, acc] of tally) {
    /* 这个面所有模型都不收 = 根本不该出现在目录里。 */
    if (acc.refusedBy === acc.declaredBy) continue;
    const options = acc.options.length > 0 ? ` (${acc.options.join('|')})` : '';
    const partial = acc.refusedBy > 0 ? ' [some models only]' : '';
    parts.push(`${name}${acc.required ? '*' : ''}${options}${partial}`);
  }
  return parts.join(', ');
}

/**
 * 「工具 → 可用模型 + 输入字段」的紧凑目录,直接拼进 system prompt。
 *
 * 返回空串 = 这一轮一条可提议的表单都没有(registry 查表失败或全下架)。
 * 调用方据此**不挂 propose_generation 工具**并如实告诉用户 —— 带着工具却
 * 没有一条能用的模型,模型只会一路提议、一路被打回。
 */
export async function buildOriToolCatalogBlock(): Promise<string> {
  const forms = await getCreationForms();

  /* 按面归拢。Map 的迭代顺序 = 装配顺序 = 目录顺序,首条就是面上的默认
     模型 —— 顺序本身是信息,别排序把它抹掉。 */
  const byTool = new Map<string, CreationFormDef[]>();
  for (const form of forms.values()) {
    if (!TOOL_INFO_BY_SLUG.has(form.tool)) continue;
    const bucket = byTool.get(form.tool);
    if (bucket) bucket.push(form);
    else byTool.set(form.tool, [form]);
  }

  const lines: string[] = [];
  /* 池签名 → 先出现的面。图像域八个面共用同一个生图池,逐面重列三十多条
     模型是纯浪费 —— 后来者写「same models as create-image」。 */
  const poolOwner = new Map<string, string>();

  for (const info of ORI_TOOL_CATALOG) {
    const toolForms = byTool.get(info.tool);
    if (!toolForms || toolForms.length === 0) continue;

    const models = [...new Set(toolForms.map((form) => form.model))];
    const signature = models.join(',');
    const owner = poolOwner.get(signature);
    if (!owner) poolOwner.set(signature, info.tool);

    const shown = models.slice(0, MODELS_PER_TOOL_MAX);
    const overflow = models.length - shown.length;
    const modelsText = owner
      ? `same models as ${owner}`
      : `${shown.join(', ')}${overflow > 0 ? ` (+${overflow} more not listed)` : ''}`;

    /* 面名(label)不进目录:与 slug 几乎同字,一行省下来的都是每回合都要
       付的常驻 token。label 只用来给确认卡兜底起标题。 */
    lines.push(`- ${info.tool} (${info.mediaType}) — ${info.whenToUse}`);
    lines.push(`  models: ${modelsText}`);
    const referenceForms = toolForms.filter((form) => form.referenceImages);
    if (referenceForms.length > 0) {
      lines.push(
        `  reference images: ${referenceForms.map((form) => `${form.model} (${form.referenceImages!.field}, max ${form.referenceImages!.max})`).join(', ')}`
      );
    }
    const fields = fieldLine(toolForms);
    if (fields) lines.push(`  input: ${fields}`);
  }

  if (lines.length === 0) return '';

  return [
    'GENERATION TOOLS — the only things you can propose. Every model id below is live right now; an id that is not on this list does not exist.',
    'Fields marked * are required. The first model listed for a tool is the house default — pick it unless there is a reason not to.',
    'Sizes, lengths and resolutions are per engine: pass what the person asked for, and if that engine cannot do it the value falls back to its own default and the tool result tells you exactly what was applied.',
    '',
    ...lines,
  ].join('\n');
}
