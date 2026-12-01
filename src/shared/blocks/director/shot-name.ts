/**
 * `getShotDisplayLabel(name, sceneIndex, shotIndex)` = `name?.trim() || Shot n.m`。
 * 我们此前两处重命名输入各写一遍 `maxLength=120` 且不清洗,粘一段带换行的
 * 文案进去会把整段存成名字。
 */

/** ASCII 控制字符(含换行/制表/DEL)。 */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
/** 零宽与方向控制符(粘贴富文本时最常混进来的隐形字符)。 */
const BIDI_CHARS = /[\u200b-\u200f\u202a-\u202e\ufeff]/g;
/** 路径分隔符(名字会进导出文件名)。 */
const PATH_CHARS = /[\\/]/g;

export const SHOT_NAME_MAX = 50;

export function sanitizeShotNameInput(value: string): string {
  return value
    .replace(CONTROL_CHARS, '')
    .replace(BIDI_CHARS, '')
    .replace(PATH_CHARS, '')
    .slice(0, SHOT_NAME_MAX);
}

/** 提交用:清洗 + trim,空串 = 清掉自定义名回到自动编号。 */
export function normalizeShotName(value: string): string {
  return sanitizeShotNameInput(value).trim();
}

/** 显示名:有自定义名用它,否则 `SHOT {场号}.{镜号}`(1-based)。 */
export function shotDisplayLabel(
  title: string | null | undefined,
  sceneIndex: number,
  shotIndex: number
): string {
  const trimmed = title?.trim();
  return trimmed && trimmed.length > 0
    ? trimmed
    : `SHOT ${sceneIndex}.${shotIndex}`;
}
