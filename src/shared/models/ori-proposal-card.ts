/**
 * 确认卡的纯零件(批⑦):参数芯片 / 缩略图行 / 张数 / 域校验 / 回执文案。
 *
 * 出卡的地方现在有两处 —— agent 的 `propose_generation`(ori-agent-turn.ts)
 * 与「Change settings」改完之后的 PATCH 重发(ori-generation.ts)。两张卡必须
 * 用**同一套**取值口径:芯片取 resolve 之后的值、缩略图只画真到得了模型的图、
 * 张数按收口后的 imageCount —— 各写一份的话,同一个 proposalId 的前后两张卡
 * 会在同样的表单值上长得不一样。所以零件抽到这里,两边只 import。
 *
 * 本文件不 import `server-only`,不碰库:全是纯函数,直接进单测。
 */
import type {
  OriGenerationMediaType,
  OriGenerationParam,
} from '@/shared/contracts/ori';

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/* ------------------------------------------------------------------ */
/* 自家媒体域                                                          */
/* ------------------------------------------------------------------ */

/**
 * 我们自己的媒体域(与各域 messages 路由的 assertOwnHost 同一组 env)。
 *
 * **在函数里读 env 而不是模块顶层**:R2_DOMAIN / S3_DOMAIN 是运行期机密,
 * workerd 下模块求值期的 `process.env` 可能还是空的,顶层常量会把整条校验
 * 永久钉成 fail-closed。
 */
export function ownMediaHosts(): string[] {
  return [
    process.env.NEXT_PUBLIC_MEDIA_BASE_URL,
    process.env.R2_DOMAIN,
    process.env.S3_DOMAIN,
  ]
    .filter((base): base is string => typeof base === 'string' && base !== '')
    .map((base) => {
      try {
        return new URL(base).host;
      } catch {
        return '';
      }
    })
    .filter((host) => host !== '');
}

export function isOwnMediaUrl(url: string, hosts: string[]): boolean {
  /* 一个域都没配 ⇒ 无从判定自家域,一律不放行(fail-closed)。 */
  if (hosts.length === 0) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && hosts.includes(parsed.host);
  } catch {
    return false;
  }
}

/** 装 URL 的键。`visualReferences` 名字里没有 url,单独点名。 */
function isUrlishKey(key: string): boolean {
  return /url/i.test(key) || key === 'visualReferences';
}

export function urlStringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  return [];
}

/**
 * 表单值里第一个**不是我们自己域**的 URL(没有就是 null)。
 *
 * 为什么是拒绝而不是悄悄剥掉:剥掉参考图会把「按这张脸重画」变成「随便画
 * 一张」,而卡上照样写着有参考图 —— 用户付了钱拿到另一件东西。拒绝并把那个
 * URL 回给调用方,模型才知道自己编了一个地址、客户端才知道哪张图不合法。
 *
 * 只扫 URL 键:提示词里出现一个 http 链接是正常写作,不该因此拒单。
 */
export function foreignUrlIn(input: Record<string, unknown>): string | null {
  const hosts = ownMediaHosts();
  const scan = (record: Record<string, unknown>): string | null => {
    for (const [key, value] of Object.entries(record)) {
      if (!isUrlishKey(key)) continue;
      for (const url of urlStringsIn(value)) {
        if (!isOwnMediaUrl(url, hosts)) return url;
      }
    }
    return null;
  };
  return scan(input) ?? scan(asRecord(input.toolParams));
}

/** 一串 URL 里第一个外站的(交接卡的 referenceUrls 用;没有就是 null)。 */
export function foreignUrlAmong(urls: readonly string[]): string | null {
  const hosts = ownMediaHosts();
  return urls.find((url) => !isOwnMediaUrl(url, hosts)) ?? null;
}

/* ------------------------------------------------------------------ */
/* 卡面                                                                */
/* ------------------------------------------------------------------ */

/**
 * 卡上那行参数芯片。
 *
 * 取的是 **resolve 之后**的值而不是表单里填的值:表单会把不支持的档位收口到
 * 该模型自己的默认(cappedParams),报价也按收口后的值算 —— 卡上写填的
 * 数就会出现「卡上 10s、实际拍 5s、按 5s 收钱」。卡面与提交面必须是同一份。
 */
const PARAM_CHIPS: readonly {
  key: string;
  label: string;
  format: (value: unknown) => string;
}[] = [
  { key: 'aspectRatio', label: 'Aspect', format: (v) => String(v) },
  {
    key: 'resolutionTier',
    label: 'Resolution',
    format: (v) => String(v).toUpperCase(),
  },
  { key: 'resolution', label: 'Resolution', format: (v) => String(v) },
  { key: 'duration', label: 'Length', format: (v) => `${v}s` },
  { key: 'quality', label: 'Quality', format: (v) => String(v) },
  { key: 'outputFormat', label: 'Format', format: (v) => String(v) },
  { key: 'editMode', label: 'Edit', format: (v) => String(v) },
  {
    key: 'generateAudio',
    label: 'Audio',
    format: (v) => (v === true ? 'On' : 'Off'),
  },
  { key: 'imageCount', label: 'Images', format: (v) => String(v) },
];

export function cardParameters(
  routeInput: Record<string, unknown>
): OriGenerationParam[] {
  const chips: OriGenerationParam[] = [];
  for (const chip of PARAM_CHIPS) {
    const value = routeInput[chip.key];
    if (value === undefined || value === null || value === '') continue;
    /* 一张图是常态,芯片位有限,不占。 */
    if (chip.key === 'imageCount' && Number(value) <= 1) continue;
    chips.push({
      label: chip.label.slice(0, 40),
      value: chip.format(value).slice(0, 80),
    });
    if (chips.length >= 12) break; /* 契约上限。 */
  }
  return chips;
}

/**
 * 缩略图行:只放图,且只放我们自己域上的(音频没有缩略图,不进这一行)。
 *
 * Video references are read from the resolved toolParams sent to the executor.
 */
export function cardReferenceUrls(
  routeInput: Record<string, unknown>
): string[] {
  const hosts = ownMediaHosts();
  const urls = [
    ...urlStringsIn(routeInput.imageUrls),
    ...urlStringsIn(routeInput.imageUrl),
    ...urlStringsIn(
      isPlainRecord(routeInput.toolParams)
        ? routeInput.toolParams.referenceImageUrls
        : undefined
    ),
  ];
  return [...new Set(urls.filter((url) => isOwnMediaUrl(url, hosts)))].slice(
    0,
    16
  );
}

/**
 * 出几件产物。真相取**解析后的 route.input**(那里的张数已经被
 * `cappedImageCount` 按模型上限收过口)而不是卡上那个数:按钮上写
 * 「Create 4 images」却只交付 1 张是投诉级差异。
 */
export function outputCountOf(routeInput: unknown, fallback?: number): number {
  const raw = isPlainRecord(routeInput) ? Number(routeInput.imageCount) : NaN;
  const n =
    Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : (fallback ?? 1);
  return Math.min(Math.max(n, 1), 8);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const FALLBACK_TITLE: Record<OriGenerationMediaType, string> = {
  image: 'New image',
  video: 'New video',
  audio: 'New audio',
  world: 'New world',
};

/* ------------------------------------------------------------------ */
/* 确认后的回执                                                        */
/* ------------------------------------------------------------------ */

/**
 * `Create video` / 多张 `Create 4 images`)。客户端拿它当一条普通消息发回来
 * (带 interaction 标记),所以文案在服务端定 —— 卡与气泡说的是同一单。
 */
export function resumeTextFor(
  mediaType: OriGenerationMediaType,
  outputCount: number
): string {
  const n = Number.isFinite(outputCount) ? Math.floor(outputCount) : 1;
  const noun: Record<OriGenerationMediaType, [string, string]> = {
    image: ['image', 'images'],
    video: ['video', 'videos'],
    audio: ['audio track', 'audio tracks'],
    world: ['world', 'worlds'],
  };
  const [one, many] = noun[mediaType];
  return n > 1 ? `Create ${n} ${many}` : `Create ${one}`;
}

/**
 * 带 interaction 的用户消息(「Create image」/「Create with changes」)附给
 * 模型的那段上下文。没有它,模型会把这三个字当成一句新需求再提一张卡 ——
 * 而那一单已经在跑、钱已经扣了。
 */
export function interactionNote(params: {
  action: 'create' | 'edit_submitted';
  jobId: string | null;
  title: string;
}): string {
  const job = params.jobId ? `Job ${params.jobId}` : 'The order';
  return `\n\n[The person pressed the card: ${params.action}. ${job} for "${params.title}" is already running — acknowledge in one sentence (what is being made, in what format). Do not propose again; the result will land in the chat.]`;
}
