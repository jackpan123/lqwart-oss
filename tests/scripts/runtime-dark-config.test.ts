/**
 * 暗发布开关脚本的**纯解析层**行为闸。
 *
 * 这个脚本是唯一能把新运行时对人打开的东西,所以它的参数层按「只允许一件事」
 * 设计:一次调用恰好一个动作,认不出的参数一律抛,`on` 这一档根本没有入口
 * (暗发布期把全网打开只能是误操作)。写库顺序也在这里钉死 —— 先写名单再开
 * flag、先关工具面再关定义面,任一时刻库被读到都不会出现「flag 开了但名单还
 * 没写」的窗口。
 *
 * 另外验一条纪律:抛出的消息里不许出现用户 id。运维会把报错整段贴进工单/群里。
 */
import { describe, expect, it } from 'vitest';

import { buildRuntimeConfigWrites } from '../../scripts/runtime/configure-dark-runtime';

const CANARY = '7f1d2c3b-4a5e-4b6c-8d9e-0a1b2c3d4e5f';
const ENV = { RUNTIME_CANARY_USER_ID: CANARY } as const;

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected a throw, but it returned');
}

describe('buildRuntimeConfigWrites:放行', () => {
  it('--enable-workbench:名单在前,flag 在后', () => {
    expect(buildRuntimeConfigWrites(['--enable-workbench'], ENV)).toEqual([
      {
        name: 'runtime_v2.allow_user_ids',
        value: JSON.stringify([CANARY]),
      },
      { name: 'definition_runtime_v2', value: 'allowlist' },
      { name: 'tool_workbench_v2:create-video', value: 'allowlist' },
    ]);
  });

  it('大写 UUID 也认', () => {
    const upper = CANARY.toUpperCase();
    expect(
      buildRuntimeConfigWrites(['--enable-workbench'], {
        RUNTIME_CANARY_USER_ID: upper,
      })[0]
    ).toEqual({
      name: 'runtime_v2.allow_user_ids',
      value: JSON.stringify([upper]),
    });
  });

  it('--disable-workbench:先关工具面,再关定义面,名单行不动', () => {
    const writes = buildRuntimeConfigWrites(['--disable-workbench'], {});
    expect(writes).toEqual([
      { name: 'tool_workbench_v2:create-video', value: 'off' },
      { name: 'definition_runtime_v2', value: 'off' },
    ]);
    expect(writes.some((w) => w.name === 'runtime_v2.allow_user_ids')).toBe(
      false
    );
  });

  it('--pricing-shadow=on / off 只碰影子计价那一行', () => {
    expect(buildRuntimeConfigWrites(['--pricing-shadow=on'], {})).toEqual([
      { name: 'kernel.pricing_shadow_v2', value: 'on' },
    ]);
    expect(buildRuntimeConfigWrites(['--pricing-shadow=off'], {})).toEqual([
      { name: 'kernel.pricing_shadow_v2', value: 'off' },
    ]);
  });

  it('关闭动作不读 RUNTIME_CANARY_USER_ID(缺了也能关)', () => {
    expect(() => buildRuntimeConfigWrites(['--disable-workbench'], {})).not.toThrow();
    expect(() => buildRuntimeConfigWrites(['--pricing-shadow=off'], {})).not.toThrow();
  });
});

describe('buildRuntimeConfigWrites:拒绝', () => {
  it('一个动作都没有 → 抛', () => {
    expect(() => buildRuntimeConfigWrites([], ENV)).toThrow();
    expect(() => buildRuntimeConfigWrites(['--confirm'], ENV)).toThrow();
  });

  it('两个动作 → 抛(不许一次改两件事)', () => {
    expect(() =>
      buildRuntimeConfigWrites(
        ['--enable-workbench', '--disable-workbench'],
        ENV
      )
    ).toThrow();
    expect(() =>
      buildRuntimeConfigWrites(
        ['--pricing-shadow=on', '--pricing-shadow=off'],
        ENV
      )
    ).toThrow();
    expect(() =>
      buildRuntimeConfigWrites(['--enable-workbench', '--enable-workbench'], ENV)
    ).toThrow();
  });

  it('多余/不认识的参数 → 抛(即使动作本身合法)', () => {
    expect(() =>
      buildRuntimeConfigWrites(['--enable-workbench', '--force'], ENV)
    ).toThrow();
    expect(() =>
      buildRuntimeConfigWrites(['--disable-workbench', 'create-video'], {})
    ).toThrow();
    expect(() => buildRuntimeConfigWrites(['--tool=create-image'], ENV)).toThrow();
  });

  it('没有「对全网打开」这个入口', () => {
    expect(() =>
      buildRuntimeConfigWrites(['--enable-workbench=on'], ENV)
    ).toThrow();
    expect(() => buildRuntimeConfigWrites(['--workbench=on'], ENV)).toThrow();
    expect(() => buildRuntimeConfigWrites(['--enable-workbench-on'], ENV)).toThrow();
  });

  it('--pricing-shadow 只收 on|off', () => {
    expect(() => buildRuntimeConfigWrites(['--pricing-shadow'], {})).toThrow();
    expect(() => buildRuntimeConfigWrites(['--pricing-shadow='], {})).toThrow();
    expect(() =>
      buildRuntimeConfigWrites(['--pricing-shadow=allowlist'], {})
    ).toThrow();
    expect(() => buildRuntimeConfigWrites(['--pricing-shadow=ON'], {})).toThrow();
    expect(() => buildRuntimeConfigWrites(['--pricing-shadow=true'], {})).toThrow();
  });

  it('RUNTIME_CANARY_USER_ID 缺失/不是 UUID → 抛', () => {
    expect(() => buildRuntimeConfigWrites(['--enable-workbench'], {})).toThrow();
    expect(() =>
      buildRuntimeConfigWrites(['--enable-workbench'], {
        RUNTIME_CANARY_USER_ID: '',
      })
    ).toThrow();
    expect(() =>
      buildRuntimeConfigWrites(['--enable-workbench'], {
        RUNTIME_CANARY_USER_ID: 'admin@example.com',
      })
    ).toThrow();
    expect(() =>
      buildRuntimeConfigWrites(['--enable-workbench'], {
        RUNTIME_CANARY_USER_ID: `${CANARY}-extra`,
      })
    ).toThrow();
    expect(() =>
      buildRuntimeConfigWrites(['--enable-workbench'], {
        RUNTIME_CANARY_USER_ID: `["${CANARY}"]`,
      })
    ).toThrow();
  });

  it('报错消息里不许出现用户 id(运维会整段外贴)', () => {
    const messages = [
      messageOf(() =>
        buildRuntimeConfigWrites(['--enable-workbench', '--force'], ENV)
      ),
      messageOf(() =>
        buildRuntimeConfigWrites(['--enable-workbench'], {
          RUNTIME_CANARY_USER_ID: `${CANARY}-extra`,
        })
      ),
      messageOf(() => buildRuntimeConfigWrites([CANARY], ENV)),
      messageOf(() =>
        buildRuntimeConfigWrites(['--enable-workbench', CANARY], ENV)
      ),
    ];

    for (const message of messages) {
      expect(message.length).toBeGreaterThan(0);
      expect(message).not.toContain(CANARY);
      // UUID 的任一段都不该漏出去。
      expect(message).not.toContain('7f1d2c3b');
    }
  });
});
