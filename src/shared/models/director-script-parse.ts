import 'server-only';

import { DIRECTOR_EPISODE_SECONDS_DEFAULT } from '@/shared/contracts/director-episode-duration';
/**
 * 长剧本 → 结构化剧集设定(micro-drama 整部剧导入,0108/S3)。
 *
 * 照 director-title.ts 的裸 fetch OpenRouter chat/completions 模式,但
 * 产出是 json_object 结构化文档:快模型(gemini-2.5-flash 级)+ 50s
 * 超时 —— Worker 路由墙钟约 65s,解析跑在路由里,不上 executor。
 * zod 校验失败 / 超时 / 空回 / 未配 key 一律返 null(路由翻 422),
 * 解析永远不因模型翻车变成 500。
 */
import {
  ScriptParseOutput,
  type ScriptParseInput,
  type ScriptParseOutput as ScriptParseOutputData,
} from '@/shared/contracts/director-script';
import { getAllConfigs } from '@/shared/models/config';

/** 解析用的模型:便宜、快、长上下文;与 agent 大脑分开(同 title 纪律)。 */
const PARSE_MODEL = 'google/gemini-2.5-flash';
/** 路由墙钟约 65s,留 15s 给鉴权/序列化/限流。 */
const PARSE_TIMEOUT_MS = 50_000;
const PARSE_MAX_TOKENS = 32768;

const SYSTEM_PROMPT = `You are a story editor for vertical micro-drama series (ReelShort / ShortMax / TopShort style). Turn the user's script or season outline into a structured series plan.

Rules:
- Merge characters that are the same person under different names or aliases into ONE entry; keep the clearest name. A phone voice, off-screen voice, flashback, older/future self or disguise of an explicitly identified character is not a separate cast member. Keep distinct people separate; do not guess identity from similar names.
- Each character needs a concrete personality and appearance, specific enough for a casting sheet. Add suggestedVoiceHint only when the script implies age/tone (e.g. "young female, bright Mandarin").
- Dedupe locations: one entry per distinct place.
- Index the source into exactly the requested number of episodes, preserving its scene order, dialogue, actions and ending. Do not invent a cliffhanger or reversal. An episode boundary does not authorize rewriting the source.
- Preserve chapter provenance in sourceChapters when chapter numbers exist. Do not merge alternate-universe extras or author afterwords into the canonical plot. Keep intimate material non-explicit.
- Each episode: a short title, a 1-2 sentence synopsis, and ordered scene beats matching the source scenes. A runtime estimate does not authorize adding, merging or removing source events.
- Preserve the source story's character goals, obstacles, stakes, and causal turns. Each beat says what a character does and what changes because of it; a new camera angle alone is not a story beat. Preserve the original conflict progression and ending.
- Do not lengthen a complete script to fit a runtime estimate. Do not invent missing plot facts, repeat dialogue or slow footage to pad it.
- Write every text field in the same language as the script.

Reply with ONLY a JSON object of this shape:
{"title": string, "logline": string, "characters": [{"name": string, "personality": string, "appearance": string, "suggestedVoiceHint": string?}], "locations": [{"name": string, "description": string}], "episodes": [{"index": number (1-based), "title": string, "synopsis": string, "sceneBeats": string[]}]}`;

/** 模型偶尔给 JSON 套 ```json 围栏 —— 剥掉再 parse。 */
function stripCodeFence(content: string): string {
  const trimmed = content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  return fenced?.[1] ?? trimmed;
}

/**
 * 解析一部剧的剧本/长大纲。任何失败(未配 key / 超时 / 非 200 / 空回 /
 * JSON 不合法 / 形状不过 zod)都回 null —— 调用方只区分「成 / 没成」。
 */
export async function parseDirectorScript(
  userId: string,
  input: ScriptParseInput
): Promise<ScriptParseOutputData | null> {
  try {
    const configs = await getAllConfigs();
    const apiKey = configs.openrouter_api_key;
    if (!apiKey) return null;
    const baseUrl = (
      configs.openrouter_base_url || 'https://openrouter.ai/api/v1'
    ).replace(/\/+$/, '');

    const targetEpisodes = input.targetEpisodes ?? 5;
    const userPrompt = [
      `Target episodes: ${targetEpisodes} (hard requirement — exactly this many)`,
      `Episode length: about ${input.episodeSeconds ?? DIRECTOR_EPISODE_SECONDS_DEFAULT} seconds each`,
      input.language ? `Language: ${input.language}` : null,
      '',
      'Script:',
      input.text,
    ]
      .filter((line): line is string => line != null)
      .join('\n');

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: PARSE_MODEL,
        max_tokens: Math.min(
          PARSE_MAX_TOKENS,
          Math.max(8192, targetEpisodes * 400)
        ),
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(PARSE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      choices?: { message?: { content?: string | null } }[];
    };
    const content = json.choices?.[0]?.message?.content ?? '';
    if (!content.trim()) return null;

    const raw = JSON.parse(stripCodeFence(content));
    // A model may number from zero. Normalize before the wire contract's >=1 gate.
    if (Array.isArray(raw?.episodes)) {
      raw.episodes = raw.episodes.map((episode: any, index: number) =>
        episode && Number.isInteger(episode.index) && episode.index >= 0
          ? { ...episode, index: index + 1 }
          : episode
      );
    }
    const parsed = ScriptParseOutput.safeParse(raw);
    if (!parsed.success) return null;
    if (parsed.data.episodes.length !== targetEpisodes) return null;
    /* 集号归一:模型偶发从 0 起编或跳号,契约只要求 ≥1 的整数 ——
       按数组序重排成 1..N,下游(EP1 看点/分集列表)才不用猜。 */
    return {
      ...parsed.data,
      episodes: parsed.data.episodes.map((episode, i) => ({
        ...episode,
        index: i + 1,
      })),
    };
  } catch {
    return null;
  }
}
