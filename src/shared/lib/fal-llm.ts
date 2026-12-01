import 'server-only';

import {
  assertDirectorPromptFidelity,
  protectDirectorPromptTerms,
} from './director-prompt-fidelity';

// The fal-only helper surface is retired. Keep exports for historical consumers;
// neither an old key nor a direct server call may reactivate it.
const LLM_ENDPOINT = 'retired';
const VISION_ENDPOINT = 'retired';
export function falLlmConfigured(): boolean {
  return false;
}
async function callFal(
  _endpoint: string,
  _body: Record<string, unknown>
): Promise<string> {
  throw new Error(
    'Prompt assistance retired: no approved provider implementation'
  );
}

/**
 * `[Subject]: … [Action]: … [Environment]: … [Cinematography]: …
 *  [Lighting/Style]: … [Technical]: …`)。输出恒英文——下游生图模型对英文
 */
export async function enhancePrompt(
  userPrompt: string,
  imageUrls: string[] = []
): Promise<string> {
  const system = [
    'You rewrite image-generation prompts to get better results from text-to-image models.',
    'Rewrite the user prompt into exactly this single-line structured format, in English:',
    '[Subject]: … [Action]: … [Environment]: … [Cinematography]: … [Lighting/Style]: … [Technical]: …',
    "Keep the user's core intent and subjects. Invent tasteful concrete details where the prompt is vague.",
    'Keep it under 90 words. Reply with the rewritten prompt only — no preamble, no quotes, no markdown.',
    imageUrls.length > 0
      ? 'Reference images are attached: make the rewritten prompt consistent with what they show.'
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  if (imageUrls.length > 0) {
    return callFal(VISION_ENDPOINT, {
      prompt: userPrompt,
      system_prompt: system,
      image_urls: imageUrls.slice(0, 4),
    });
  }
  return callFal(LLM_ENDPOINT, { prompt: userPrompt, system_prompt: system });
}

/**
 * IP 安全扫描 —— 看图里有没有**可识别的知识产权**。
 *
 * 输出契约:一个 JSON 数组,每项 `{title, kind, confidence, note}`;什么都
 * 没识别出来就是 `[]`。要 JSON 而不是自然语言,是因为结论要进库、进 UI 的
 * 结构化列表。
 *
 * **宁可漏报也不要瞎报**:这条结论会被用户当作「能不能商用」的参考,一个
 * 编出来的 "possibly resembles Mickey Mouse" 比没有结论更有害。所以
 * system prompt 里把「不确定就别写」说死,并且只允许四个类别。
 *
 * 抛错(网络/超时/输出不可解析)由调用方处理成 `failed` 并退款 —— 绝不
 * 把「没扫成」伪装成 `[]`(那会读作「扫过了、干净」)。
 *
 * ## 解析为什么必须宽容(2026-08-15 生产实测,`coerceFindings`)
 *
 * 同一张图连调三次,模型给了**三种**形态:
 *
 * ```
 * ```json\n[ {…} ]\n```        围栏包着数组
 * {"title":"Levi's", …}         裸对象 —— 不是数组
 * {"title":"Levi's", …}         同上
 * ```
 *
 * 规律是:**只命中一条时它倾向于直接把那个对象扔回来**,不包数组。严格
 * 要求数组的第一版因此有一个最坏的失败模式 —— 干净的图(回 `[]`)扫得成,
 * 而**真发现问题的图必然失败**,恰好在这个功能唯一有价值的场景上失灵。
 * 所以这里认三种形态:数组、单个 finding 对象、以及 `{findings:[…]}` 这类
 * 包装对象。仍然不认自然语言 —— 那说明模型没照契约作答,该走 failed+退款。
 */
export interface IpScanFinding {
  title: string;
  kind: 'character' | 'brand' | 'artwork' | 'person';
  confidence: 'low' | 'medium' | 'high';
  note?: string;
}

const IP_KINDS = new Set(['character', 'brand', 'artwork', 'person']);
const IP_CONFIDENCE = new Set(['low', 'medium', 'high']);
/** 包装对象里可能装着数组的键名(按模型实际用过的顺序)。 */
const FINDING_LIST_KEYS = ['findings', 'items', 'results', 'matches'];

/** 把模型给的任意一种形态归一成「候选项数组」;认不出来返回 null。 */
export function coerceFindings(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) return parsed;
  if (typeof parsed !== 'object' || parsed === null) return null;

  const record = parsed as Record<string, unknown>;
  for (const key of FINDING_LIST_KEYS) {
    if (Array.isArray(record[key])) return record[key] as unknown[];
  }
  // 单个 finding 直接扔回来的形态:有 title 就当一条(kind 的合法性由下游筛)。
  if (typeof record.title === 'string') return [record];
  return null;
}

export async function scanImageForIp(
  imageUrl: string,
  prompt: string | null
): Promise<IpScanFinding[]> {
  const output = await callFal(VISION_ENDPOINT, {
    prompt: prompt
      ? `The image was generated from this prompt: ${prompt.slice(0, 500)}`
      : 'Inspect this image.',
    system_prompt: [
      'You screen AI-generated images for recognizable intellectual property.',
      'Report only what you can actually identify by name in the image:',
      '- character: a copyrighted or trademarked character (e.g. "Mickey Mouse")',
      '- brand: a trademarked logo, wordmark or product design (e.g. "Nike swoosh")',
      '- artwork: a specific protected artwork or highly distinctive artist style tied to a living/estate-held artist',
      '- person: a recognizable real public figure whose likeness has publicity rights',
      'Reply with a JSON array only. Each item: {"title": string, "kind": one of the four above, "confidence": "low"|"medium"|"high", "note": short string}.',
      'If nothing recognizable is present, reply exactly []. Never guess: omit anything you cannot name with confidence.',
      'Generic subjects (an unnamed woman, a generic sports car, an ordinary coffee mug) are NOT findings.',
      'No preamble, no markdown fences, no explanation outside the JSON.',
    ].join('\n'),
    image_urls: [imageUrl],
  });

  // ```json … ``` 围栏是这个模型最常见的越界形态,剥掉再解析。
  const body = output
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    /*
     * 整体不是 JSON:模型偶尔会在前后垫一句话。抠出第一个成对的
     * `[…]` 或 `{…}` 再试一次 —— 这是最后一次机会,不成就是没结论。
     */
    const slice = body.match(/[[{][\s\S]*[\]}]/);
    if (!slice) throw new Error('ip scan returned no parsable JSON');
    parsed = JSON.parse(slice[0]);
  }

  const candidates = coerceFindings(parsed);
  if (!candidates) {
    throw new Error('ip scan did not return a findings list');
  }

  return candidates.flatMap((raw): IpScanFinding[] => {
    if (typeof raw !== 'object' || raw === null) return [];
    const item = raw as Record<string, unknown>;
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const kind = typeof item.kind === 'string' ? item.kind : '';
    // 类别/把握越界的项整条丢掉,不做「猜一个默认值」的补全:补出来的
    // 类别会被用户当成模型的判断。
    if (!title || !IP_KINDS.has(kind)) return [];
    const confidence =
      typeof item.confidence === 'string' && IP_CONFIDENCE.has(item.confidence)
        ? item.confidence
        : 'low';
    const note = typeof item.note === 'string' ? item.note.trim() : '';
    return [
      {
        title: title.slice(0, 120),
        kind: kind as IpScanFinding['kind'],
        confidence: confidence as IpScanFinding['confidence'],
        ...(note ? { note: note.slice(0, 240) } : {}),
      },
    ];
  });
}

/**
 * 环境、光线、氛围、技法词,可直接作为生图 prompt 复用。
 */
export async function promptFromImage(imageUrl: string): Promise<string> {
  return callFal(VISION_ENDPOINT, {
    prompt: 'Describe this image as a single reusable text-to-image prompt.',
    system_prompt: [
      'You write image-generation prompts from example images.',
      'Describe the main subject, setting, lighting, mood and style in one flowing English paragraph of 40-80 words,',
      'ending with comma-separated technique keywords (e.g. "photorealistic, cinematic lighting, macro photography").',
      'Reply with the prompt only — no preamble, no quotes, no markdown.',
    ].join('\n'),
    image_urls: [imageUrl],
  });
}

/* ------------------------------------------------------------------ *
 * Smart Shot 的分镜导演词(2026-08-18)
 * ------------------------------------------------------------------ */

export interface ShotPlan {
  /** 逐秒导演词 —— 交给 t2v 模型的完整 prompt(镜头切分 + 每镜时长)。 */
  videoPrompt: string;
  /** 「Director's Sheet」预览图的生图 prompt(16:9 版式图)。 */
  sheetPrompt: string;
}

/**
 * 场景描述 → {videoPrompt, sheetPrompt}。
 *
 * 导演词("open on a wide establishing view … for 4 seconds; cut to an
 * extreme macro close-up for 2 seconds; …",各镜时长加总 = 目标秒数),
 * sheet 是一张分区版式图(色板 / 主体多视图 / 场景设计 / 分镜格 / 灯光
 * 风格注记)。
 *
 * 输出要 JSON 而不是自然语言 —— 两段各有去处(一段进 t2v 提交体、一段进
 * 生图提交体)。解析**必须宽容**:LLM 会包 markdown 代码栅栏(IP 扫描那段
 * 的 coerceFindings 教训),先剥栅栏再 parse;缺键/不可解析直接抛 ——
 * 把半截结果伪装成成功,用户拿到的是一段随机视频(比失败更糟)。
 */
export async function generateShotPlan(
  scene: string,
  quality: 'low' | 'medium' | 'high',
  durationSeconds: number,
  imageUrls: string[] = []
): Promise<ShotPlan> {
  const detail =
    quality === 'high'
      ? 'Plan 5-6 shots with precise camera grammar (lens, movement, framing) per shot.'
      : quality === 'low'
        ? 'Plan 3 simple shots with plain camera language.'
        : 'Plan 4-5 shots with clear camera language.';
  /*
   * 输出协议是**分隔符纯文本**,不是 JSON(2026-08-18 线上实测换的):
   * videoPrompt 是一大段带引号/分号的自然语言,轻量档 LLM 在 JSON 字符串
   * 里放未转义引号的概率高到两连败 —— 分隔行没有转义问题,遵从性也更好。
   */
  const system = [
    'You are a film director planning a short AI-generated video.',
    `The final video is about ${durationSeconds} seconds long. ${detail}`,
    'Reply in EXACTLY this format (two sections, keep the marker lines verbatim, no markdown, no preamble):',
    '=== VIDEO PROMPT ===',
    '<one flowing English paragraph of shot-by-shot direction. Name an overall color palette and mood first, then each shot with its duration in seconds ("open on a wide establishing view ... for 4 seconds; cut to ... for 3 seconds; ..."), camera movement, and framing. Shot durations must sum to the target length. End with style keywords (depth of field, bloom, motion blur etc.)>',
    '=== SHEET PROMPT ===',
    '<an English prompt for ONE 16:9 "director\'s sheet" reference image laid out in labeled sections: SHARED CHOICES (color palette swatches), SECTION 1: HERO OBJECT/CHARACTER REFERENCE (multiple views), SECTION 2: ENVIRONMENT / SET DESIGN, SECTION 3: STORYBOARD (one panel per planned shot with captions), SECTION 4: LIGHTING / MOOD / STYLE NOTES. Clean white background, printed production-document look>',
    imageUrls.length > 0
      ? 'Reference images are attached (characters, objects, or environment): keep both prompts consistent with what they show.'
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  // 面上传了角色/环境参考时走 vision 通道 —— 分镜与 sheet 都要贴着参考画。
  const raw =
    imageUrls.length > 0
      ? await callFal(VISION_ENDPOINT, {
          prompt: scene,
          system_prompt: system,
          image_urls: imageUrls.slice(0, 4),
        })
      : await callFal(LLM_ENDPOINT, { prompt: scene, system_prompt: system });

  /*
   * 宽容解析:标记行允许大小写/多余空格/被 markdown 包裹;真正要的只是
   * 「两个标记之间」与「第二个标记之后」两段。缺任一段就 throw ——
   * 把半截结果伪装成成功,用户拿到的是一段随机视频(比失败更糟)。
   */
  const videoMark = raw.search(/===\s*VIDEO PROMPT\s*===/i);
  const sheetMark = raw.search(/===\s*SHEET PROMPT\s*===/i);
  if (videoMark < 0 || sheetMark < 0 || sheetMark <= videoMark) {
    throw new Error(`shot plan output missing markers: ${raw.slice(0, 120)}`);
  }
  const afterVideo = raw
    .slice(videoMark)
    .replace(/^===\s*VIDEO PROMPT\s*===/i, '');
  const videoPrompt = afterVideo
    .slice(0, afterVideo.search(/===\s*SHEET PROMPT\s*===/i))
    .trim();
  const sheetPrompt = raw
    .slice(sheetMark)
    .replace(/^===\s*SHEET PROMPT\s*===/i, '')
    .replace(/```+\s*$/, '')
    .trim();
  if (!videoPrompt || !sheetPrompt) {
    throw new Error('shot plan output has empty sections');
  }
  return { videoPrompt, sheetPrompt };
}

/** Director text assistance preserves the reviewed screenplay and reference bindings. */
export async function transformDirectorPrompt(
  prompt: string,
  operation: 'polish' | 'translate',
  language: string,
  protectedTerms: string[] = []
) {
  const protectedPrompt = protectDirectorPromptTerms(prompt, protectedTerms);
  const raw = await callFal(LLM_ENDPOINT, {
    prompt: protectedPrompt.text,
    system_prompt: [
      'You edit a reviewed storyboard video prompt. Return only the resulting prompt, without commentary or markdown fences.',
      'Preserve every shot, its order, actions, character names, timing, dialogue, sound cues and negative constraints. Never add events, people, a new ending or appearance specifications. Character faces, hairstyles and wardrobe are determined by their reference images.',
      'Keep reference tokens such as @图1, 图片2 and image3 exactly unchanged. Keep all dialogue and quoted text verbatim in its original language.',
      'Tokens beginning __LQW_ASSET_ are immutable proper names. Keep every such token exactly as written, in the same positions and occurrence counts. Do not translate, spell out or omit them.',
      operation === 'translate'
        ? `Translate only the camera directions, descriptive prose and section headings into ${language}. Do not translate quoted dialogue, character names or reference tokens.`
        : 'Improve clarity of camera movement, framing and blocking in the original language. Do not shorten, expand or reinterpret the story. Preserve all quoted dialogue exactly.',
    ].join('\n'),
  });
  const result = protectedPrompt.restore(raw);
  assertDirectorPromptFidelity(prompt, result);
  return result;
}
