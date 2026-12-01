/** Narration cannot manufacture execution receipts. Keep complete step text until
 * its job references can be checked against real tool results. */
export function directorReceiptJobIds(value: unknown): string[] {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? {});
  return [
    ...text.matchAll(
      /(?:jobId|job_id)["'\s:`]*[=:]?["'\s`]*([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})/gi
    ),
  ].map((m) => m[1]);
}

export function verifiedDirectorNarration(
  text: string,
  knownJobIds: ReadonlySet<string>
): string {
  const fabricatedReceipt = /(?:^|\n)\s*\[did\]/i.test(text);
  const unknownJob = directorReceiptJobIds(text).some(
    (id) => !knownJobIds.has(id)
  );
  if (!fabricatedReceipt && !unknownJob) return text;
  return /[\u3400-\u9fff]/.test(text)
    ? '本轮回复包含未经实际任务记录证实的完成信息，已拦截。请以已生成的素材和任务卡为准；本轮未据此认定制作或验收完成。'
    : 'The completion claim was not verified by actual task receipts and was withheld. Generated assets and task cards are authoritative; this text does not confirm production or playback approval.';
}
