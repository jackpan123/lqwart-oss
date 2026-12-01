/**
 * 这条测试挡的是一种很具体的事故:有人改了试点定义、跑了单测(绿)、提了 PR,
 * 但忘了 `pnpm definitions:compile`。于是仓库里的产物还是旧的,而线上读的正是
 * 产物 —— 表现为「代码改了、面板没变」,没有任何报错。`pnpm definitions:check`
 * 在 typecheck 里做同一件事,这里再钉一遍是为了让**测试**也能定位到具体是哪
 * 一份产物、差在哪一段。
 *
 * 另一半是**客户端面的泄露闸**:客户端产物会整份发到浏览器,供应商 slug /
 * 端点 id / 方言键一旦进去就等于公开了我们的供给结构。不是「密钥泄露」那种
 * 事故,但同样不可逆 —— 所以按字符串搜,而不是靠 code review 记得。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  CLIENT_ARTIFACT_PATH,
  COMPATIBILITY_ARTIFACT_PATH,
  SERVER_ARTIFACT_PATH,
  compilePilot,
  renderPilotArtifacts,
} from '../../scripts/definitions/compile';

const result = compilePilot();
const rendered = renderPilotArtifacts(result);
const byPath = new Map(rendered.map((entry) => [entry.path, entry.contents]));

const readArtifact = (path: string): string => readFileSync(path, 'utf8');

describe('签入的定义产物', () => {
  it('编译成功,两条试点绑定都在报告里', () => {
    expect(result.ok).toBe(true);
    expect(result.report.entries.map((entry) => entry.bindingId)).toEqual([
      'gpt-image-2-create-image',
      'seedance-2-0-create-video',
    ]);
  });

  it.each([
    ['client', CLIENT_ARTIFACT_PATH],
    ['server', SERVER_ARTIFACT_PATH],
    ['compatibility', COMPATIBILITY_ARTIFACT_PATH],
  ])('%s 面与现编逐字节一致', (_face, path) => {
    expect(readArtifact(path)).toBe(byPath.get(path));
  });

  it('三份产物都以换行收尾(少了它每次改动都会污染一行 diff)', () => {
    for (const entry of rendered) expect(entry.contents.endsWith('\n')).toBe(true);
  });

  it('同一份输入渲染两次给出同一串字节', () => {
    const again = renderPilotArtifacts(compilePilot());
    expect(again.map((entry) => entry.contents)).toEqual(
      rendered.map((entry) => entry.contents)
    );
  });

  it('客户端面不带供应商信息,也不带服务端那一半', () => {
    const client = readArtifact(CLIENT_ARTIFACT_PATH);
    // 键名……
    expect(client).not.toContain('providerSlug');
    expect(client).not.toContain('providerModelId');
    expect(client).not.toContain('adapterDialectKey');
    // ……以及**取值**:键名搜干净了不等于值没漏进去(端点 id 完全可能顺着某个
    // 展示字段/兜底文案溜进客户端面,那时键名是无辜的 `description`)。
    expect(client).not.toContain('fal.image.gpt-image');
    expect(client).not.toContain('fal.video.generic');
    expect(client).not.toContain('openrouter');
    expect(client).not.toContain('bytedance/');
    expect(client).not.toContain('openai/');
    expect(client).not.toContain('fal-ai/');

    const parsed = JSON.parse(client) as Record<string, unknown>;
    expect(parsed).not.toHaveProperty('server');
    // 版本头留着:RSC 要能自己回答「这是哪一版编译器/运行时/定义编出来的」。
    expect(Object.keys(parsed).sort()).toEqual([
      'artifactHash',
      'client',
      'compilerVersion',
      'definitionVersion',
      'runtimeVersion',
      'sourceHash',
    ]);
    expect(parsed.definitionVersion).toBe('pilot-v1');
  });

  it('服务端面是完整产物(客户端那一半 + 审计名单)', () => {
    const server = JSON.parse(readArtifact(SERVER_ARTIFACT_PATH)) as {
      client: { shadowBindings: string[] };
      server: { auditBindings: string[] };
    };
    expect(server.server.auditBindings).toEqual([
      'gpt-image-2-create-image',
      'seedance-2-0-create-video',
    ]);
    expect(server.client.shadowBindings).toEqual(server.server.auditBindings);
  });
});
