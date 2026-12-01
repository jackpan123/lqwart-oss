/** Translate infrastructure quota errors; they are not the user's credit balance. */
export function directorTurnErrorMessage(raw: string): string {
  if (
    /requires more credits|available credits given your current in-flight requests|fewer max_tokens|openrouter\.ai\/settings\/credits/i.test(
      raw
    )
  ) {
    return '导演服务暂时无法完成回复，已有制作结果和进度已保存。可查看已有成片，或稍后继续。';
  }
  return raw;
}
