/**
 * 暗发布队列闸的行为闸 —— 「谁能看见新运行时」这件事只有一处判据,而且**每一
 * 条岔路都往关的方向倒**。
 *
 * 这个文件测两层:
 *
 *  1. 纯判定 `resolveRuntimeFlags`(注入 reader,不碰库):行位缺失、名单是坏
 *     JSON、名单不是数组、模式写错、没有登录用户、用户不在名单、`on` 撞暗发布
 *     阶段 —— 全部必须 disabled,且**理由各不相同**。理由是运维唯一能看的诊断
 *     面:全都回一个 `false` 时,「忘了写 allowlist 行」与「用户没登录」在生产
 *     上长得一模一样,只能靠猜。
 *     只发一条查询、两面 flag 同时 allowlist 才开、任何库/登录异常都回
 *     `{enabled:false, decisions:[]}` 而不是抛给页面。
 *
 * 为什么不用 mock 掉库来测第二层:这一层唯一的实质内容就是「三个行名一次查完
 * 再交给纯判定」。mock 掉 drizzle 等于把被测内容全 mock 光,只剩一句自证。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  resolveRuntimeFlags,
  runtimeToolWorkbenchFlag,
  RUNTIME_ALLOWLIST_CONFIG_NAME,
  type RuntimeFlagName,
} from '@/platform/runtime/feature-flags';
import * as schema from '@/config/db/schema.postgres';
import { getUserInfo } from '@/shared/models/user';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

/* ------------------------------------------------------------------ *
 * 第一层:纯判定
 * ------------------------------------------------------------------ */

const DEFINITION_FLAG: RuntimeFlagName = 'definition_runtime_v2';
const TOOL_FLAG: RuntimeFlagName = 'tool_workbench_v2:create-video';
const BOTH: readonly RuntimeFlagName[] = [DEFINITION_FLAG, TOOL_FLAG];

const CANARY = '7f1d2c3b-4a5e-4b6c-8d9e-0a1b2c3d4e5f';
const OTHER = '00000000-1111-4222-8333-444444444444';

/** 只回「表里真有的行」的 reader —— 与 `select … where name in (…)` 同形。 */
function fakeReader(rows: Readonly<Record<string, string>>) {
  return vi.fn(async (names: readonly string[]) => {
    const found = new Map<string, string>();
    for (const name of names) {
      const value = rows[name];
      if (value !== undefined) found.set(name, value);
    }
    return found as ReadonlyMap<string, string>;
  });
}

async function decide(
  rows: Readonly<Record<string, string>>,
  context: { userId: string | null; phase: 'dark' | 'public' },
  names: readonly RuntimeFlagName[] = BOTH
) {
  const resolved = await resolveRuntimeFlags(fakeReader(rows), names, context);
  return [...resolved.values()];
}

const DARK_CANARY = { userId: CANARY, phase: 'dark' as const };

describe('resolveRuntimeFlags:失败一律关', () => {
  it('行位缺失 → missing(而不是「默认开」)', async () => {
    const decisions = await decide({}, DARK_CANARY);
    expect(decisions.map((d) => [d.name, d.enabled, d.mode, d.reason])).toEqual([
      [DEFINITION_FLAG, false, null, 'missing'],
      [TOOL_FLAG, false, null, 'missing'],
    ]);
  });

  it('模式写错(大小写/错别字)→ unknown_mode', async () => {
    const decisions = await decide(
      { [DEFINITION_FLAG]: 'ON', [TOOL_FLAG]: 'enabled' },
      DARK_CANARY
    );
    expect(decisions.map((d) => d.reason)).toEqual([
      'unknown_mode',
      'unknown_mode',
    ]);
    expect(decisions.every((d) => d.enabled)).toBe(false);
    // 写错的原值不该被当成模式回出去 —— 下游只认三档。
    expect(decisions.map((d) => d.mode)).toEqual([null, null]);
  });

  it('显式 off → off', async () => {
    const decisions = await decide(
      { [DEFINITION_FLAG]: 'off', [TOOL_FLAG]: 'off' },
      DARK_CANARY
    );
    expect(decisions.map((d) => [d.mode, d.enabled, d.reason])).toEqual([
      ['off', false, 'off'],
      ['off', false, 'off'],
    ]);
  });

  it('allowlist 但名单行根本不在 → malformed', async () => {
    const decisions = await decide(
      { [DEFINITION_FLAG]: 'allowlist', [TOOL_FLAG]: 'allowlist' },
      DARK_CANARY
    );
    expect(decisions.map((d) => d.reason)).toEqual(['malformed', 'malformed']);
    expect(decisions.every((d) => d.enabled)).toBe(false);
  });

  it('名单是坏 JSON → malformed(不是「解析失败就放行」)', async () => {
    const decisions = await decide(
      {
        [DEFINITION_FLAG]: 'allowlist',
        [TOOL_FLAG]: 'allowlist',
        [RUNTIME_ALLOWLIST_CONFIG_NAME]: `${CANARY}`,
      },
      DARK_CANARY
    );
    expect(decisions.map((d) => d.reason)).toEqual(['malformed', 'malformed']);
  });

  it('名单是合法 JSON 但不是字符串数组 → malformed', async () => {
    const objectShaped = await decide(
      {
        [DEFINITION_FLAG]: 'allowlist',
        [RUNTIME_ALLOWLIST_CONFIG_NAME]: JSON.stringify({ ids: [CANARY] }),
      },
      DARK_CANARY,
      [DEFINITION_FLAG]
    );
    expect(objectShaped[0].reason).toBe('malformed');

    const mixedArray = await decide(
      {
        [DEFINITION_FLAG]: 'allowlist',
        [RUNTIME_ALLOWLIST_CONFIG_NAME]: JSON.stringify([CANARY, 42]),
      },
      DARK_CANARY,
      [DEFINITION_FLAG]
    );
    expect(mixedArray[0].reason).toBe('malformed');
  });

  it('没有登录用户 → no_user(空名单也不放行)', async () => {
    const decisions = await decide(
      {
        [DEFINITION_FLAG]: 'allowlist',
        [TOOL_FLAG]: 'allowlist',
        [RUNTIME_ALLOWLIST_CONFIG_NAME]: JSON.stringify([CANARY]),
      },
      { userId: null, phase: 'dark' }
    );
    expect(decisions.map((d) => d.reason)).toEqual(['no_user', 'no_user']);
    expect(decisions.every((d) => d.enabled)).toBe(false);
  });

  it('用户不在名单 → not_in_allowlist', async () => {
    const decisions = await decide(
      {
        [DEFINITION_FLAG]: 'allowlist',
        [TOOL_FLAG]: 'allowlist',
        [RUNTIME_ALLOWLIST_CONFIG_NAME]: JSON.stringify([OTHER]),
      },
      DARK_CANARY
    );
    expect(decisions.map((d) => d.reason)).toEqual([
      'not_in_allowlist',
      'not_in_allowlist',
    ]);
  });

  it('暗发布阶段的 on 不是「对全网开」而是拒绝 → public_on_in_dark', async () => {
    const decisions = await decide(
      { [DEFINITION_FLAG]: 'on', [TOOL_FLAG]: 'on' },
      DARK_CANARY
    );
    expect(decisions.map((d) => [d.mode, d.enabled, d.reason])).toEqual([
      ['on', false, 'public_on_in_dark'],
      ['on', false, 'public_on_in_dark'],
    ]);
  });

  it('空名单数组 → not_in_allowlist(合法但谁也不放)', async () => {
    const decisions = await decide(
      {
        [DEFINITION_FLAG]: 'allowlist',
        [RUNTIME_ALLOWLIST_CONFIG_NAME]: '[]',
      },
      DARK_CANARY,
      [DEFINITION_FLAG]
    );
    expect(decisions[0].reason).toBe('not_in_allowlist');
  });
});

describe('resolveRuntimeFlags:唯一放行路径', () => {
  it('两行 allowlist + 用户在名单 → 全 enabled', async () => {
    const decisions = await decide(
      {
        [DEFINITION_FLAG]: 'allowlist',
        [TOOL_FLAG]: 'allowlist',
        [RUNTIME_ALLOWLIST_CONFIG_NAME]: JSON.stringify([OTHER, CANARY]),
      },
      DARK_CANARY
    );

    expect(
      decisions.map(({ name, enabled, reason }) => ({ name, enabled, reason }))
    ).toEqual([
      { name: 'definition_runtime_v2', enabled: true, reason: 'allowlisted' },
      {
        name: 'tool_workbench_v2:create-video',
        enabled: true,
        reason: 'allowlisted',
      },
    ]);
  });

  it('公开阶段的 on 才放行 → reason on', async () => {
    const decisions = await decide(
      { [DEFINITION_FLAG]: 'on', [TOOL_FLAG]: 'on' },
      { userId: null, phase: 'public' }
    );
    expect(decisions.map((d) => [d.enabled, d.reason])).toEqual([
      [true, 'on'],
      [true, 'on'],
    ]);
  });

  it('reader 只被调用一次,且一次要齐所有 flag 行 + 名单行', async () => {
    const reader = fakeReader({});
    await resolveRuntimeFlags(reader, BOTH, DARK_CANARY);

    expect(reader).toHaveBeenCalledTimes(1);
    const requested = reader.mock.calls[0][0];
    expect([...requested].sort()).toEqual(
      [DEFINITION_FLAG, TOOL_FLAG, RUNTIME_ALLOWLIST_CONFIG_NAME].sort()
    );
  });

  it('runtimeToolWorkbenchFlag 拼的就是行名', () => {
    expect(runtimeToolWorkbenchFlag('create-video')).toBe(TOOL_FLAG);
  });
});

/* ------------------------------------------------------------------ *
 * 第二层:生产闸(真 PGlite)
 * ------------------------------------------------------------------ */

let realDb: KernelTestDb;
let selectSpy: ReturnType<typeof vi.fn>;
let gateDb: unknown;

vi.mock('@/core/db', () => ({ db: () => gateDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/shared/models/user', () => ({
  getUserInfo: vi.fn(async () => undefined),
}));

const { getCurrentRuntimeWorkbenchGate } = await import(
  '@/shared/models/runtime-flags'
);

type SessionUser = NonNullable<Awaited<ReturnType<typeof getUserInfo>>>;
const mockGetUserInfo = vi.mocked(getUserInfo);

async function seedConfig(rows: Readonly<Record<string, string>>) {
  const values = Object.entries(rows).map(([name, value]) => ({ name, value }));
  if (values.length > 0) await realDb.insert(schema.config).values(values);
}

beforeEach(async () => {
  ({ db: realDb } = await createKernelTestDb());
  // 只暴露 select:被测代码只允许发一条查询,多一个入口就测不出「发了两条」。
  selectSpy = vi.fn((columns: never) => realDb.select(columns));
  gateDb = { select: selectSpy };
  mockGetUserInfo.mockResolvedValue({ id: CANARY } as unknown as SessionUser);
});

describe('getCurrentRuntimeWorkbenchGate', () => {
  it('两面 flag allowlist + 用户在名单 → 开,且只发一条查询', async () => {
    await seedConfig({
      [DEFINITION_FLAG]: 'allowlist',
      [TOOL_FLAG]: 'allowlist',
      [RUNTIME_ALLOWLIST_CONFIG_NAME]: JSON.stringify([CANARY]),
    });

    const gate = await getCurrentRuntimeWorkbenchGate('create-video');

    expect(gate.enabled).toBe(true);
    expect(
      gate.decisions.map(({ name, enabled, reason }) => ({
        name,
        enabled,
        reason,
      }))
    ).toEqual([
      { name: 'definition_runtime_v2', enabled: true, reason: 'allowlisted' },
      {
        name: 'tool_workbench_v2:create-video',
        enabled: true,
        reason: 'allowlisted',
      },
    ]);
    expect(selectSpy).toHaveBeenCalledTimes(1);
  });

  it('只开了定义面、工具面没登记 → 关', async () => {
    await seedConfig({
      [DEFINITION_FLAG]: 'allowlist',
      [RUNTIME_ALLOWLIST_CONFIG_NAME]: JSON.stringify([CANARY]),
    });

    const gate = await getCurrentRuntimeWorkbenchGate('create-video');
    expect(gate.enabled).toBe(false);
    expect(gate.decisions.map((d) => d.reason)).toEqual([
      'allowlisted',
      'missing',
    ]);
  });

  it('登录的是别人 → 关', async () => {
    await seedConfig({
      [DEFINITION_FLAG]: 'allowlist',
      [TOOL_FLAG]: 'allowlist',
      [RUNTIME_ALLOWLIST_CONFIG_NAME]: JSON.stringify([OTHER]),
    });

    const gate = await getCurrentRuntimeWorkbenchGate('create-video');
    expect(gate.enabled).toBe(false);
    expect(gate.decisions.every((d) => d.reason === 'not_in_allowlist')).toBe(
      true
    );
  });

  it('未登录 → 关(名单齐也不放)', async () => {
    mockGetUserInfo.mockResolvedValue(undefined);
    await seedConfig({
      [DEFINITION_FLAG]: 'allowlist',
      [TOOL_FLAG]: 'allowlist',
      [RUNTIME_ALLOWLIST_CONFIG_NAME]: JSON.stringify([CANARY]),
    });

    const gate = await getCurrentRuntimeWorkbenchGate('create-video');
    expect(gate.enabled).toBe(false);
    expect(gate.decisions.every((d) => d.reason === 'no_user')).toBe(true);
  });

  it('库里写的是 on(暗发布阶段)→ 仍然关', async () => {
    await seedConfig({ [DEFINITION_FLAG]: 'on', [TOOL_FLAG]: 'on' });

    const gate = await getCurrentRuntimeWorkbenchGate('create-video');
    expect(gate.enabled).toBe(false);
    expect(gate.decisions.every((d) => d.reason === 'public_on_in_dark')).toBe(
      true
    );
  });

  it('库炸了 → {enabled:false, decisions:[]},不往页面抛', async () => {
    gateDb = {
      select: () => {
        throw new Error('connection terminated unexpectedly');
      },
    };

    await expect(
      getCurrentRuntimeWorkbenchGate('create-video')
    ).resolves.toEqual({ enabled: false, decisions: [] });
  });

  it('登录查询炸了 → {enabled:false, decisions:[]}', async () => {
    mockGetUserInfo.mockRejectedValue(new Error('session store unreachable'));
    await seedConfig({
      [DEFINITION_FLAG]: 'allowlist',
      [TOOL_FLAG]: 'allowlist',
      [RUNTIME_ALLOWLIST_CONFIG_NAME]: JSON.stringify([CANARY]),
    });

    await expect(
      getCurrentRuntimeWorkbenchGate('create-video')
    ).resolves.toEqual({ enabled: false, decisions: [] });
  });

  it('会话里的 id 是空串 → no_user(名单里那条 "" 不构成身份)', async () => {
    /*
     * 名单是运维手填的 JSON,`[""]` 这种笔误进得去;会话层在异常态下也可能给出
     * 一个空 id。两件事撞上,判定层就会「比对成功」并以 `allowlisted` 放行 ——
     * 一个**没有身份**的人拿到了灰度面,而理由行还写着「他在名单里」。取数这
     * 一层把空/纯空白的 id 归一成 null,让它只可能落到 no_user。
     */
    mockGetUserInfo.mockResolvedValue({ id: '' } as unknown as SessionUser);
    await seedConfig({
      [DEFINITION_FLAG]: 'allowlist',
      [TOOL_FLAG]: 'allowlist',
      [RUNTIME_ALLOWLIST_CONFIG_NAME]: JSON.stringify(['']),
    });

    const gate = await getCurrentRuntimeWorkbenchGate('create-video');
    expect(gate.enabled).toBe(false);
    expect(gate.decisions.every((d) => d.reason === 'no_user')).toBe(true);
  });

  it('会话里的 id 全是空白 → 同样是 no_user', async () => {
    mockGetUserInfo.mockResolvedValue({ id: '   ' } as unknown as SessionUser);
    await seedConfig({
      [DEFINITION_FLAG]: 'allowlist',
      [TOOL_FLAG]: 'allowlist',
      [RUNTIME_ALLOWLIST_CONFIG_NAME]: JSON.stringify(['   ']),
    });

    const gate = await getCurrentRuntimeWorkbenchGate('create-video');
    expect(gate.enabled).toBe(false);
    expect(gate.decisions.every((d) => d.reason === 'no_user')).toBe(true);
  });

  it('value 为 NULL 的行等同于没登记 → 关', async () => {
    await realDb.insert(schema.config).values([
      { name: DEFINITION_FLAG, value: null },
      { name: TOOL_FLAG, value: null },
    ]);

    const gate = await getCurrentRuntimeWorkbenchGate('create-video');
    expect(gate.enabled).toBe(false);
    expect(gate.decisions.every((d) => d.reason === 'missing')).toBe(true);
  });
});
