/**
 * 定义编译器:规范化 JSON 与确定性发射。
 *
 * 这份产物会被三处消费(浏览器名录、服务端受理、事后对账),三处必须看到
 * **同一串字节**。所以编译器里没有时间戳、没有随机数、没有绝对路径、没有环境
 * 变量,连对象键顺序都不许影响哈希 —— 键顺序是「同一份定义在两台机器上编出
 * 不同哈希」最常见的来源(JSON.parse 保留插入顺序,而插入顺序取决于谁先写)。
 *
 * 反过来:**数组顺序必须影响哈希**。字段顺序就是渲染顺序,选择器顺序就是模型
 * 列表顺序 —— 把它们排序掉等于让「换个顺序」这件事在版本比对里消失。
 *
 * 最后一条是自证:注入一个读时钟的 lowerer,编译器必须**自己发现**两次降级
 * 结果不一致并报 `EMIT_NONDETERMINISTIC`,而不是把先算出来的那份发出去。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  compileDefinitionBundle,
  compileDefinitionBundleWith,
  lowerDefinitionArtifact,
} from '@/platform/definitions/compiler';
import {
  DEFINITION_COMPILER_VERSION,
  canonicalSha256,
  canonicalStringify,
} from '@/platform/definitions/compiler/canonical-json';
import { DEFINITION_RUNTIME_TARGET } from '@/platform/definitions/runtime-target';

import { clone, fixtureContext, fixtureTarget, validBundle } from './fixtures';

/** 深度重建:同样的数据,对象键按**相反**顺序插入。 */
function reverseKeyOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseKeyOrder);
  if (value !== null && typeof value === 'object') {
    const rebuilt: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).reverse()) {
      rebuilt[key] = reverseKeyOrder((value as Record<string, unknown>)[key]);
    }
    return rebuilt;
  }
  return value;
}

describe('canonical json', () => {
  it('ignores object key insertion order', () => {
    const left = { b: 1, a: { d: [1, 2], c: 'x' } };
    const right = { a: { c: 'x', d: [1, 2] }, b: 1 };

    expect(canonicalStringify(left)).toBe(canonicalStringify(right));
    expect(canonicalSha256(left)).toBe(canonicalSha256(right));
    expect(canonicalStringify(left)).toBe('{"a":{"c":"x","d":[1,2]},"b":1}');
  });

  it('sorts keys by code point, not by locale', () => {
    // 'Z' (0x5A) 必须排在 'a' (0x61) 前面 —— localeCompare 会给出相反的结果,
    // 而它的结果还跟运行环境的 ICU 数据有关。
    expect(canonicalStringify({ a: 1, Z: 2, _: 3 })).toBe(
      '{"Z":2,"_":3,"a":1}'
    );
  });

  it('keeps array order significant', () => {
    expect(canonicalStringify([1, 2])).not.toBe(canonicalStringify([2, 1]));
    expect(canonicalSha256([1, 2])).not.toBe(canonicalSha256([2, 1]));
  });

  it('rejects every value JSON cannot carry', () => {
    const rejected: unknown[] = [
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      () => 'nope',
      new Date('2026-08-20T00:00:00.000Z'),
      new Map([['a', 1]]),
      new Set([1]),
      Symbol('nope'),
      BigInt(10),
    ];

    for (const value of rejected) {
      expect(() => canonicalStringify(value), String(value)).toThrow();
      expect(() => canonicalStringify([value]), String(value)).toThrow();
      expect(() => canonicalStringify({ nested: value }), String(value)).toThrow();
    }

    expect(canonicalStringify({ ok: [1, 'x', true, null] })).toBe(
      '{"ok":[1,"x",true,null]}'
    );
  });

  it('hashes UTF-8 bytes to a stable 64-hex digest', () => {
    expect(canonicalSha256({})).toMatch(/^[0-9a-f]{64}$/);
    // 明确钉一个值:哈希实现换了(比如换成 hex-of-utf16)这行会红。
    expect(canonicalSha256({})).toBe(
      '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a'
    );
  });
});

describe('runtime target constant', () => {
  it('declares a serializable target the compiler can consume', () => {
    expect(DEFINITION_RUNTIME_TARGET.runtimeVersion).toBe('1.0.0');
    expect(DEFINITION_RUNTIME_TARGET.fieldKinds).toHaveLength(7);
    expect(DEFINITION_RUNTIME_TARGET.parameterOps).toHaveLength(9);
    expect(DEFINITION_RUNTIME_TARGET.pricingUnits).toEqual([
      'job',
      'image',
      'second',
    ]);
    /*
     * 名单里的每一条都必须在仓库里真有 `.../{tool}/[model]/page.tsx` —— 写上去
     * 而路由不存在,编译器就会放行一条死链,表现为用户点开 404 而不是编译期红。
     * create-video 那条在 Task 10 补齐(suite/create-video/[model]/page.tsx)。
     */
    expect(DEFINITION_RUNTIME_TARGET.deepLinkTools).toEqual([
      'create-image',
      'create-video',
    ]);
    expect(DEFINITION_RUNTIME_TARGET.adapterDialectKeys).toEqual([
      'fal.video.generic',
      'fal.image.gpt-image',
    ]);
    // 常量本身必须是纯 JSON(它要进产物哈希的输入侧)。
    expect(() => canonicalStringify(DEFINITION_RUNTIME_TARGET)).not.toThrow();
  });
});

describe('deterministic emission', () => {
  it('produces byte-identical artifacts on repeated compiles', () => {
    const first = compileDefinitionBundle(validBundle(), fixtureContext());
    const second = compileDefinitionBundle(validBundle(), fixtureContext());

    expect(first.artifact).not.toBeNull();
    expect(second.artifact).not.toBeNull();
    expect(first.sourceHash).toBe(second.sourceHash);
    expect(first.artifact?.artifactHash).toBe(second.artifact?.artifactHash);

    // 三串字节:整份产物、客户端面、服务端面。
    expect(canonicalStringify(first.artifact)).toBe(
      canonicalStringify(second.artifact)
    );
    expect(canonicalStringify(first.artifact?.client)).toBe(
      canonicalStringify(second.artifact?.client)
    );
    expect(canonicalStringify(first.artifact?.server)).toBe(
      canonicalStringify(second.artifact?.server)
    );
  });

  it('stamps the artifact hash of everything except the hash itself', () => {
    const artifact = compileDefinitionBundle(
      validBundle(),
      fixtureContext()
    ).artifact;
    if (!artifact) throw new Error('expected an artifact');

    const { artifactHash, ...rest } = artifact;
    expect(artifactHash).toBe(canonicalSha256(rest));
    expect(artifact.sourceHash).toBe(canonicalSha256(validBundle()));
    expect(artifact.compilerVersion).toBe(DEFINITION_COMPILER_VERSION);
    expect(artifact.runtimeVersion).toBe(fixtureTarget().runtimeVersion);
    expect(artifact.definitionVersion).toBe(validBundle().manifestVersion);
  });

  it('is blind to object key order in the source bundle', () => {
    const straight = compileDefinitionBundle(validBundle(), fixtureContext());
    const reordered = compileDefinitionBundle(
      reverseKeyOrder(validBundle()),
      fixtureContext()
    );

    expect(reordered.ok).toBe(true);
    expect(reordered.sourceHash).toBe(straight.sourceHash);
    expect(reordered.artifact?.artifactHash).toBe(
      straight.artifact?.artifactHash
    );
  });

  it('is sensitive to field order and selector order', () => {
    const baseline = compileDefinitionBundle(validBundle(), fixtureContext());

    const swappedFields = clone(validBundle());
    const fields = swappedFields.tools[0].fields;
    [fields[2], fields[3]] = [fields[3], fields[2]];
    const swapped = compileDefinitionBundle(swappedFields, fixtureContext());
    expect(swapped.ok).toBe(true);
    expect(swapped.artifact?.artifactHash).not.toBe(
      baseline.artifact?.artifactHash
    );

    const selectorA = clone(validBundle());
    selectorA.tools[0].selector.virtualModels = ['auto', 'sketch'];
    const selectorB = clone(validBundle());
    selectorB.tools[0].selector.virtualModels = ['sketch', 'auto'];
    expect(
      compileDefinitionBundle(selectorA, fixtureContext()).artifact
        ?.artifactHash
    ).not.toBe(
      compileDefinitionBundle(selectorB, fixtureContext()).artifact
        ?.artifactHash
    );
  });

  it('catches a lowerer that is not a pure function of its input', () => {
    let nonce = 0;
    const result = compileDefinitionBundleWith(validBundle(), fixtureContext(), {
      /*
       * 读时钟的 lowerer。加一个单调 nonce 不是为了「作弊」,是因为两次降级
       * 通常落在同一毫秒里 —— 只读 `Date.now()` 的话这条测试会在快机器上
       * 随机变绿,而它要证的恰恰是「编译器能发现不纯」。
       */
      lower: (input) => ({
        ...lowerDefinitionArtifact(input),
        definitionVersion: `${Date.now()}-${(nonce += 1)}`,
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.artifact).toBeNull();
    const issue = result.report.issues.find(
      (candidate) => candidate.code === 'EMIT_NONDETERMINISTIC'
    );
    expect(issue?.phase).toBe('emit');
    expect(issue?.severity).toBe('error');
    expect(nonce).toBe(2);
  });

  it('matches the plain entry point when the real lowerer is injected', () => {
    const injected = compileDefinitionBundleWith(
      validBundle(),
      fixtureContext(),
      { lower: lowerDefinitionArtifact }
    );

    expect(canonicalStringify(injected.artifact)).toBe(
      canonicalStringify(
        compileDefinitionBundle(validBundle(), fixtureContext()).artifact
      )
    );
  });
});

describe('compiler purity', () => {
  it('reads no clock, no randomness, no environment and no filesystem', () => {
    const compilerDir = fileURLToPath(
      new URL('../../src/platform/definitions/compiler/', import.meta.url)
    );
    const files = readdirSync(compilerDir).filter((name) =>
      name.endsWith('.ts')
    );
    expect(files.length).toBeGreaterThan(0);

    const forbidden = [
      'Date.now(',
      'new Date(',
      'Math.random(',
      'process.env',
      'node:fs',
      'node:path',
    ];
    for (const name of files) {
      const source = readFileSync(`${compilerDir}${name}`, 'utf8');
      for (const needle of forbidden) {
        expect(source, `${name} must not use ${needle}`).not.toContain(needle);
      }
    }
  });
});
