/**
 * 短格式 `M:SS` 只给 Shot 面的裁剪条用,两者别混。
 *
 *     i=Math.floor(t%3600/60);return `${pad(r)}:${pad(i)}:${pad(t%60)}`}
 *   function m(e){...return 0===r?`${i}:${n}`:`${r}:${pad(i)}:${n}`}
 */

const pad2 = (n: number) => String(n).padStart(2, '0');

/** `HH:MM:SS` —— 运输条、全屏弹层、标尺刻度都用它。 */
export function formatTimecode(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(total % 60)}`;
}

/** `M:SS`(不足一小时)/ `H:MM:SS` —— Shot 面裁剪条读数。 */
export function formatShortTimecode(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = pad2(total % 60);
  return hours === 0
    ? `${minutes}:${seconds}`
    : `${hours}:${pad2(minutes)}:${seconds}`;
}
