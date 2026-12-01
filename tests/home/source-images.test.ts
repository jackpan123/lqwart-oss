/**
 * 七个图生图工具的源图必须真的进提交体。
 *
 * 这组测试守的是一个**不报错的失败**:源图没送 → 模型只拿到 prompt →
 * 自己另画一张 → 前端拿到图、状态成功、账也扣了,只有人眼能看出「这不是
 * 我上传的那张」。CI 里没有任何别的东西够得着这条链路。
 */
import { describe, expect, it } from 'vitest';

import { collectSourceImages } from '@/shared/blocks/image-suite/source-images';
import { IMAGE_TOOLS } from '@/shared/blocks/image-suite/data';
import type { ToolField } from '@/shared/blocks/image-suite/types';

/** 造一个只关心 kind 的最小 field。 */
const field = (kind: ToolField['kind']): ToolField =>
  ({ kind }) as unknown as ToolField;

describe('collectSourceImages', () => {
  it('按 field 声明序取 upload 槽,非 upload 槽不参与', () => {
    const fields = [
      field('prompt'),
      field('upload'), // index 1
      field('slider'),
      field('upload'), // index 3
    ];
    expect(
      collectSourceImages(fields, { 1: 'https://a/1.png', 3: 'https://a/2.png' })
    ).toEqual(['https://a/1.png', 'https://a/2.png']);
  });

  it('索引按 fields 下标而不是 upload 槽的序号 —— 错位就会送错图', () => {
    const fields = [field('prompt'), field('upload')];
    // 若实现误用「第 0 个 upload 槽 → uploads[0]」,这里会取到 prompt 槽的值
    expect(collectSourceImages(fields, { 0: 'https://wrong', 1: 'https://right' })).toEqual([
      'https://right',
    ]);
  });

  it('空槽跳过而不占位:第二槽没填时数组只有一项,不是 [url, null]', () => {
    const fields = [field('upload'), field('upload')];
    const out = collectSourceImages(fields, { 0: 'https://a/1.png', 1: null });
    expect(out).toEqual(['https://a/1.png']);
    expect(out).toHaveLength(1);
  });

  it('前面的槽空、后面的槽有值时不补位 —— 后者会成为主图', () => {
    const fields = [field('upload'), field('upload')];
    expect(collectSourceImages(fields, { 0: null, 1: 'https://a/2.png' })).toEqual([
      'https://a/2.png',
    ]);
  });

  it('一张都没传时返回空数组(调用方据此整字段省略,避免 fal 对 t2i 报 422)', () => {
    expect(collectSourceImages([field('upload')], {})).toEqual([]);
    expect(collectSourceImages([field('prompt')], { 0: 'https://a' })).toEqual([]);
  });

  it('空串当作没填(UploadField 清空后可能留空串而不是 null)', () => {
    expect(collectSourceImages([field('upload')], { 0: '' })).toEqual([]);
  });
});

describe('真实工具配置', () => {
  const withUpload = IMAGE_TOOLS.filter((tool) =>
    tool.fields.some((f) => f.kind === 'upload')
  );

  it('每个带槽的工具,填满槽后都能收集到与槽数相同的源图', () => {
    for (const tool of withUpload) {
      const uploads: Record<number, string> = {};
      tool.fields.forEach((f, index) => {
        if (f.kind === 'upload') uploads[index] = `https://media.test/${tool.slug}-${index}.png`;
      });
      const slots = tool.fields.filter((f) => f.kind === 'upload').length;
      expect(collectSourceImages(tool.fields, uploads)).toHaveLength(slots);
    }
  });

  it('face-swap 有两个槽,且收集顺序与声明序一致(顺序反了就是换错脸)', () => {
    const faceSwap = IMAGE_TOOLS.find((t) => t.slug === 'face-swap');
    expect(faceSwap).toBeDefined();
    const indices = faceSwap!.fields
      .map((f, index) => (f.kind === 'upload' ? index : -1))
      .filter((i) => i >= 0);
    expect(indices).toHaveLength(2);

    const [first, second] = indices;
    expect(
      collectSourceImages(faceSwap!.fields, {
        [first]: 'https://media.test/source-face.png',
        [second]: 'https://media.test/target.png',
      })
    ).toEqual(['https://media.test/source-face.png', 'https://media.test/target.png']);
  });
});
