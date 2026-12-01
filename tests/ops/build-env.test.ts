import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(
  readFileSync(join(process.cwd(), 'package.json'), 'utf8')
) as { scripts: Record<string, string> };

/*
 * 构建期 env 的门禁。
 *
 * `NEXT_PUBLIC_*` 是**构建时内联**的:漏一个,产物里就是空字符串,而且不报错 ——
 * 只在运行时表现成「功能安静地不工作」。deploy.yml 刻意不重复注入这些值
 * (注释写着"cf:deploy 脚本自身已内联"),所以 cf:deploy 这一行就是唯一的真相源,
 * 值得钉住。
 *
 * 2026-08-10 的代价:NEXT_PUBLIC_MEDIA_BASE_URL 没被内联,生产上 assetUrl() 恒
 * 返回 null —— 资产库整个空掉、生成出的图也渲染不出来,而 CI 全绿、部署全绿。
 */
describe('cf:deploy build-time env', () => {
  /*
   * 2026-08-14 部署链搬平台原生(79c4a08):env 内联真相源从 cf:deploy 一行
   * 挪到 cf:build(cf:deploy = `pnpm cf:build && pnpm cf:deploy:cd`),
   * 钉的值不变量不变 —— 改为钉 cf:build,链式断言留在 cf:deploy。
   */
  const cfBuild = pkg.scripts['cf:build'] ?? '';
  const cfDeploy = pkg.scripts['cf:deploy'] ?? '';

  it.each([
    ['DATABASE_PROVIDER', 'postgresql'],
    ['NEXT_PUBLIC_GENERATION_V2', '1'],
  ])('pins %s=%s', (name, value) => {
    expect(cfBuild).toContain(`${name}=${value}`);
  });

  // The public URL has no sensible default: the build stops when it is missing.
  it('requires NEXT_PUBLIC_APP_URL', () => {
    expect(cfBuild).toContain('NEXT_PUBLIC_APP_URL=${NEXT_PUBLIC_APP_URL:?set NEXT_PUBLIC_APP_URL}');
  });

  it('passes NEXT_PUBLIC_MEDIA_BASE_URL through, empty when unset', () => {
    expect(cfBuild).toContain('NEXT_PUBLIC_MEDIA_BASE_URL=${NEXT_PUBLIC_MEDIA_BASE_URL:-}');
  });

  it('keeps build and deploy in one chain so the inlined env reaches both', () => {
    // 链式调用:cf:build 内联 env、cf:deploy:cd 只做上传 —— build 产物里的
    // 内联值不会在两步之间丢失。平台原生 CD(79c4a08)把原来的单行拆成
    // `pnpm cf:build && pnpm cf:deploy:cd`,两个半段分别钉住。
    expect(cfDeploy).toMatch(/^pnpm cf:build && pnpm cf:deploy:cd$/);
    expect(pkg.scripts['cf:build'] ?? '').toContain(
      'opennextjs-cloudflare build'
    );
    expect(pkg.scripts['cf:deploy:cd'] ?? '').toContain(
      'opennextjs-cloudflare deploy'
    );
  });
});
