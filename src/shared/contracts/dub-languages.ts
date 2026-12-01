/**
 * Dub Video 的目标语言表(LQW-110)—— 前台侧板与服务端闸、fal 方言表共用这一份。
 *
 * 放在 shared/contracts 是因为两侧都要 import:客户端组件(video-suite 的
 * 语言侧板)不能碰 server-only 的 video-forms.ts / video-catalog.ts。
 *
 * Punjabi (India) / Sindhi (India) 两条供应商(HeyGen)没有对应语种,不摆假行。
 */
export const DUB_LANGUAGES = [
  { code: 'en', label: 'English (US)' },
  { code: 'zh_cn', label: 'Chinese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'pt_br', label: 'Portuguese (Brazil)' },
  { code: 'es', label: 'Spanish' },
  { code: 'es_419', label: 'Spanish (Latin America)' },
  { code: 'de', label: 'German' },
  { code: 'fr', label: 'French' },
  { code: 'it', label: 'Italian' },
  { code: 'ru', label: 'Russian' },
  { code: 'th', label: 'Thai' },
  { code: 'ar', label: 'Arabic' },
  { code: 'tr', label: 'Turkish' },
  { code: 'vi', label: 'Vietnamese' },
  { code: 'id', label: 'Indonesian' },
  { code: 'ta', label: 'Tamil (India)' },
  { code: 'ml', label: 'Malayalam (India)' },
  { code: 'kn', label: 'Kannada (India)' },
  { code: 'gu', label: 'Gujarati (India)' },
  { code: 'hi', label: 'Hindi (India)' },
] as const;

export type DubLanguageCode = (typeof DUB_LANGUAGES)[number]['code'];

export const DUB_LANGUAGE_CODES: readonly DubLanguageCode[] = DUB_LANGUAGES.map(
  (language) => language.code
);

const CODE_SET: ReadonlySet<string> = new Set(DUB_LANGUAGE_CODES);

export function isDubLanguageCode(value: unknown): value is DubLanguageCode {
  return typeof value === 'string' && CODE_SET.has(value);
}

export function dubLanguageLabel(code: string): string | undefined {
  return DUB_LANGUAGES.find((language) => language.code === code)?.label;
}
