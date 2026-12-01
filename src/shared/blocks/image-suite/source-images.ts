/**
 * 工具面的 upload 槽 → 提交体的 `imageUrls`。
 *
 * 独立成一个纯函数只为一件事:让它可被测试钉住。这段逻辑此前内联在
 * `workbench.tsx` 的 handleGenerate 里,而那里没有任何测试够得着 ——
 * 于是「七个图生图工具提交时不带源图」这个缺陷活了很久:executor 侧
 * (`lanes.ts:467-469`)早就把「job.input 的结构化字段必须真正抵达适配器」
 * 修好了,前端却从没往 `imageUrls` 里放过东西,表现是**看起来出图了、
 * 跟用户上传的那张毫无关系**(模型只拿到了 prompt,自己另画一张)。
 * 这种失败不报错、不红灯,只能靠测试守。
 */
import type { ToolField } from './types';

/**
 * 按 field 声明序取出已填的 upload 槽。
 *
 * **顺序即语义**:首个是待加工主图 —— `src/platform/kernel/provider.ts:46`
 * 的 `imageUrls` 与 fal 适配器的 `image_urls` 都按这个约定读。face-swap
 * 有两个槽(源脸 / 目标图),顺序反了就是换错脸,而两张图都在、都合法,
 * 后端无从校验。
 *
 * 空槽跳过而不是占位:`imageUrls` 是位置数组,塞 null/'' 进去会把后面
 * 的图整体挪位。「第二个槽没填」在提交体里的正确表达是数组只有一项,
 * 不是 `[url, null]`。
 *
 * 返回空数组时调用方应**整字段省略**,不要送 `imageUrls: []` ——
 * fal 对纯 t2i 模型收到未知字段会 422(见 `extensions/ai/fal/images.ts`)。
 */
export function collectSourceImages(
  fields: readonly ToolField[],
  uploads: Record<number, string | null>
): string[] {
  return fields
    .map((field, index) => (field.kind === 'upload' ? uploads[index] : null))
    .filter((url): url is string => Boolean(url));
}
