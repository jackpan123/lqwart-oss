/**
 * 边缘变换 URL 的语义闸。
 *
 * 三条钉死的语义,每条都对应一个会**静默**炸的失效模式:
 * 1. 开关关闭 ⇒ 恒回 null。变换要 owner 先在 CF 后台启用,未启用时
 *    `/cdn-cgi/image/` 整条路径是 404;若这里漏回 null,每个缩略图都裂。
 * 2. 视频/音频 ⇒ 恒回 null。asset-card 的视频分支判据是
 *    `kind === 'video' && thumbUrl === null`,一旦给视频回了非 null,
 *    mp4 会被交给 next/image 渲成 `<img src="…mp4">` 而整格空白。
 * 3. 拼接形状。放错段位的 URL 不会报错,只会 404。
 *
 * 开关是模块级常量(NEXT_PUBLIC_* 构建期内联),故用 resetModules +
 * 动态 import 切换两种世界。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const PNG = 'https://media.example.com/gen/job-1/a1/o0.png';

async function loadWith(enabled: string | undefined) {
  vi.resetModules();
  if (enabled === undefined) delete process.env.NEXT_PUBLIC_MEDIA_TRANSFORM;
  else process.env.NEXT_PUBLIC_MEDIA_TRANSFORM = enabled;
  return import('@/shared/lib/media-transform');
}

afterEach(() => {
  delete process.env.NEXT_PUBLIC_MEDIA_TRANSFORM;
  vi.resetModules();
});

describe('mediaTransformUrl', () => {
  it('开关未配置/关闭时恒回 null —— 与引入前逐字节同形', async () => {
    for (const flag of [undefined, '0', '', 'true']) {
      const { mediaTransformUrl } = await loadWith(flag);
      expect(mediaTransformUrl(PNG)).toBeNull();
    }
  });

  it('开关打开时把变换段插在 origin 与 key 之间', async () => {
    const { mediaTransformUrl, THUMB_WIDTH } = await loadWith('1');
    expect(mediaTransformUrl(PNG)).toBe(
      `https://media.example.com/cdn-cgi/image/width=${THUMB_WIDTH},format=auto,onerror=redirect/gen/job-1/a1/o0.png`
    );
  });

  it('宽度可按位选档(网格 vs 面板预览)', async () => {
    const { mediaTransformUrl, PREVIEW_WIDTH } = await loadWith('1');
    expect(mediaTransformUrl(PNG, PREVIEW_WIDTH)).toContain(
      `width=${PREVIEW_WIDTH},`
    );
  });

  it('视频/音频恒回 null —— 否则 mp4 会被 next/image 渲成空白格', async () => {
    const { mediaTransformUrl } = await loadWith('1');
    for (const key of ['o0.mp4', 'o0.webm', 'o0.mp3', 'o0.wav']) {
      expect(
        mediaTransformUrl(`https://media.example.com/gen/job-1/a1/${key}`)
      ).toBeNull();
    }
  });

  it('webp 放行而 webm 不放行(一字之差,别写成前缀匹配)', async () => {
    const { mediaTransformUrl } = await loadWith('1');
    expect(
      mediaTransformUrl('https://media.example.com/gen/j/a1/o0.webp')
    ).not.toBeNull();
    expect(
      mediaTransformUrl('https://media.example.com/gen/j/a1/o0.webm')
    ).toBeNull();
  });

  it('空值与畸形串回 null,不拼出必然 404 的串', async () => {
    const { mediaTransformUrl } = await loadWith('1');
    expect(mediaTransformUrl(null)).toBeNull();
    expect(mediaTransformUrl('')).toBeNull();
    expect(mediaTransformUrl('/gen/job-1/a1/o0.png')).toBeNull();
  });

  it('带 query 的 URL 按路径判扩展名(lqcors 那类参数不该干扰判定)', async () => {
    const { mediaTransformUrl } = await loadWith('1');
    expect(mediaTransformUrl(`${PNG}?lqcors=1`)).not.toBeNull();
  });

  it('LQW-208 实测后缩图档仍是 640 + format=auto(改了 = 换缓存键)', async () => {
    const { mediaTransformUrl, THUMB_WIDTH } = await loadWith('1');
    expect(THUMB_WIDTH).toBe(640);
    expect(mediaTransformUrl(PNG)).toContain('/width=640,format=auto,');
  });
});

describe('mediaOrigin(preconnect 目标,LQW-208)', () => {
  it('只回 origin,不带路径与尾斜杠', async () => {
    const { mediaOrigin } = await loadWith(undefined);
    expect(mediaOrigin('https://media.example.com')).toBe(
      'https://media.example.com'
    );
    expect(mediaOrigin('https://media.example.com/')).toBe(
      'https://media.example.com'
    );
    expect(mediaOrigin('https://media.example.com/some/prefix')).toBe(
      'https://media.example.com'
    );
  });

  it('未配置 / 畸形 / 非 http(s) 回 null —— 不发指向错误主机的提示', async () => {
    const { mediaOrigin } = await loadWith(undefined);
    expect(mediaOrigin('')).toBeNull();
    expect(mediaOrigin('media.example.com')).toBeNull();
    expect(mediaOrigin('/relative')).toBeNull();
    expect(mediaOrigin('ftp://media.example.com')).toBeNull();
  });

  it('与变换开关无关:开关关着原图也从媒体域来,照样值得预热', async () => {
    const { mediaOrigin } = await loadWith('0');
    expect(mediaOrigin('https://media.example.com')).toBe(
      'https://media.example.com'
    );
  });
});
