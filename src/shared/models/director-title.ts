import 'server-only';

/**
 * (从「serum called Lumiere … tagline "Glow, quietly."」里提出来的),不是等
 * agent 首轮再改。我们此前拿 brief 头 60 字当项目名,主页卡片上一排
 * 对不上;agent 后来虽会 set_project_settings 起名,但那已经是首轮之后的事,
 * 而且首轮一死名字就永远是 brief。
 *
 * 一次极短的补全:小模型、几十个 token、4 秒超时;任何失败(没配 key /
 * 超时 / 空回)都退回 brief 派生名,创建永远不因起名失败而失败。
 */
import { getAllConfigs } from '@/shared/models/config';

/** 起名用的模型:便宜、快;与 agent 大脑(Sonnet 5)分开,免得一次起名花几分钱。 */
const TITLE_MODEL = 'anthropic/claude-haiku-4.5';
const TITLE_TIMEOUT_MS = 4_000;
const TITLE_MAX_CHARS = 48;

/** brief 派生的兜底名(与此前 createDirectorStory 的做法一致)。 */
export function fallbackDirectorTitle(brief: string): string {
  const derived = brief.replace(/\s+/g, ' ').trim().slice(0, 60);
  return derived || 'Untitled';
}

function cleanTitle(raw: string): string | null {
  const firstLine = raw
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return null;
  const cleaned = firstLine
    .replace(/^title\s*:\s*/i, '')
    .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '')
    .replace(/[.!?]+$/g, '')
    .trim();
  if (!cleaned || cleaned.length > TITLE_MAX_CHARS) return null;
  /* 模型偶尔会把整段 brief 复述回来:超过 6 个词就当失败,走兜底。 */
  if (cleaned.split(/\s+/).length > 6) return null;
  return cleaned;
}

/**
 * 给 brief 起一个 2~4 个词的片名。空 brief 直接回 'Untitled'。
 */
export async function deriveDirectorTitle(brief: string): Promise<string> {
  const trimmed = brief.trim();
  if (!trimmed) return 'Untitled';
  const fallback = fallbackDirectorTitle(trimmed);
  try {
    const configs = await getAllConfigs();
    const apiKey = configs.openrouter_api_key;
    if (!apiKey) return fallback;
    const baseUrl = (configs.openrouter_base_url || 'https://openrouter.ai/api/v1').replace(
      /\/+$/,
      ''
    );
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: TITLE_MODEL,
        max_tokens: 24,
        temperature: 0.4,
        messages: [
          {
            role: 'system',
            content:
              'You name films. Reply with ONLY a title of two to four words in Title Case — no quotes, no punctuation, no explanation. Prefer a brand or character name from the brief plus its key phrase, the way a director would title the piece (e.g. "Shore Thing", "Eye of the Sun", "Lumiere Glow Quietly"). Never repeat the brief.',
          },
          { role: 'user', content: trimmed.slice(0, 2000) },
        ],
      }),
      signal: AbortSignal.timeout(TITLE_TIMEOUT_MS),
    });
    if (!res.ok) return fallback;
    const json = (await res.json()) as {
      choices?: { message?: { content?: string | null } }[];
    };
    const content = json.choices?.[0]?.message?.content ?? '';
    return cleanTitle(content) ?? fallback;
  } catch {
    return fallback;
  }
}
