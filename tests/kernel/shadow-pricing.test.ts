/**
 * 影子计价观测(Task 11 第一半)—— 纯函数一侧。
 *
 * 这个文件盯三件事:
 * ① **观测里绝不能出现敏感值**。受理路径上的输入带着 prompt、带着签名 URL
 *   (`X-Amz-Signature=…`,泄漏即等于把对象读权限发出去)、还可能带着客户端
 *   自报的价钱。观测要进 Cloud Logging,所以断言写成「序列化之后整串里查不到」
 *   —— 按字段逐个断言的话,哪天多了一层嵌套就漏了。
 * ② **每一条失败路径都返回一个观测值,不抛**。影子计价挂在资金路径旁边,抛
 *   出去就有可能把一单正常受理带崩(内核那侧还有一层 catch,但一层不算保险)。
 * ③ **默认值语义**:老链路的 create-video 输入里根本没有 `mode` 这个键,按
 *   定义里评审过的默认档 `normal` 计 —— 这正是 v2(80/秒 × 5 = 400)与 v1
 *   (26/秒 × 5 = 130)拉开 270 分差的地方。
 */
import type { CompiledDefinitionArtifact } from '@/platform/definitions/compiler';
import { buildShadowPricingObservation } from '@/platform/definitions/shadow-pricing';
import { describe, expect, it } from 'vitest';

import serverArtifactJson from '@/config/definitions/generated/pilot-v1.server.json';

/**
 * JSON import 的字面量类型对不上契约的联合类型,过一手 unknown(与
 * runtime-catalog 同款姿态;产物形状由编译期契约测试保证)。
 */
const ARTIFACT = serverArtifactJson as unknown as CompiledDefinitionArtifact;

const SIGNED_URL =
  'https://media.example.com/library/mirror/x.png?X-Amz-Signature=abc123';

/** 老链路(v1)提交上来的、已归一化的 create-video 输入:没有 `mode` 键。 */
function legacyInput(overrides: Record<string, unknown> = {}) {
  return {
    tool: 'create-video',
    prompt: 'ocean sunrise',
    visualReferences: [SIGNED_URL],
    duration: 5,
    resolution: '720p',
    aspectRatio: '16:9',
    generateAudio: true,
    generate_audio: true,
    // 客户端自报的价:绝不能被观测原样抄进日志(否则就成了「客户端说多少
    // 就记多少」的旁路证据链)。
    clientQuotedCredits: 350,
    ...overrides,
  };
}

function observe(
  overrides: Partial<Parameters<typeof buildShadowPricingObservation>[0]> = {},
  artifact?: CompiledDefinitionArtifact
) {
  return buildShadowPricingObservation(
    {
      canonicalModelId: 'seedance-2.0',
      tool: 'create-video',
      capability: 'video.t2v',
      idempotencyKey: 'idem-shadow-1',
      normalizedInput: legacyInput(),
      v1PriceVersion: 'pv49-seedance-2.0',
      v1Credits: 130,
      ...overrides,
    },
    artifact
  );
}

/** 产物的深拷贝 —— 注入用的 fixture 改的是副本,真产物不受影响。 */
const cloneArtifact = (): CompiledDefinitionArtifact =>
  structuredClone(ARTIFACT);

function createVideoOf(artifact: CompiledDefinitionArtifact) {
  const tool = artifact.server.tools.find(
    (candidate) => candidate.tool.toolId === 'create-video'
  );
  if (!tool) throw new Error('fixture: create-video missing from artifact');
  return tool;
}

describe('buildShadowPricingObservation — 观测形状与脱敏', () => {
  it('老链路输入按评审默认档 mode=normal 报价,且观测里没有任何敏感值', async () => {
    const observation = await observe();

    expect(observation).toMatchObject({
      event: 'pricing_shadow_v2',
      status: 'quoted',
      canonicalModelId: 'seedance-2.0',
      tool: 'create-video',
      capability: 'video.t2v',
      // 去重键:重放会走到同一份观测,聚合时靠它把重复的剔掉。
      idempotencyKey: 'idem-shadow-1',
      v1Credits: 130,
      v2FinalCredits: 400,
      deltaCredits: 270,
      definitionVersion: 'pilot-v1',
    });
    const serialized = JSON.stringify(observation);
    expect(serialized).not.toContain('ocean sunrise');
    expect(serialized).not.toContain('X-Amz-Signature');
    expect(serialized).not.toContain('clientQuotedCredits');

    // 报价出处可追:命中的是 normal+720p 那条 80/秒的规则。
    expect(observation.ruleId).toBe('seedance-2-0-normal-720p');
    expect(observation.pricingVersion).toBe('pilot-v1');
    expect(observation.v1PriceVersion).toBe('pv49-seedance-2.0');
    expect(observation.dimensionsFingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('走另一档规则时报价随之改变(fast + 480p = 30/秒)', async () => {
    const observation = await observe({
      normalizedInput: legacyInput({
        mode: 'fast',
        resolution: '480p',
        duration: 6,
      }),
    });

    expect(observation.status).toBe('quoted');
    expect(observation.v2FinalCredits).toBe(180);
    expect(observation.deltaCredits).toBe(50);
    expect(observation.ruleId).toBe('seedance-2-0-fast-480p');
  });

  it('指纹只认已声明的维度:键序变了不变,prompt/签名 URL 变了也不变', async () => {
    const a = await observe();
    const b = await observe({
      normalizedInput: {
        generate_audio: true,
        resolution: '720p',
        duration: 5,
        prompt: 'a completely different prompt',
        aspectRatio: '16:9',
        generateAudio: true,
        visualReferences: [
          'https://media.example.com/other.png?X-Amz-Signature=z',
        ],
        tool: 'create-video',
      },
    });
    const c = await observe({ normalizedInput: legacyInput({ duration: 7 }) });

    expect(b.dimensionsFingerprint).toBe(a.dimensionsFingerprint);
    // 维度真变了(时长)指纹必须变,否则这个指纹什么也证明不了。
    expect(c.dimensionsFingerprint).not.toBe(a.dimensionsFingerprint);
  });
});

describe('buildShadowPricingObservation — 找不到定义', () => {
  it('模型不在产物里', async () => {
    const observation = await observe({ canonicalModelId: 'no-such-model' });
    expect(observation).toMatchObject({
      status: 'definition_not_found',
      canonicalModelId: 'no-such-model',
      tool: 'create-video',
      // 去重键在每一条状态路径上都要带,否则失败分布也没法按单去重。
      idempotencyKey: 'idem-shadow-1',
      definitionVersion: 'pilot-v1',
      v2FinalCredits: null,
      deltaCredits: null,
      pricingVersion: null,
      ruleId: null,
      dimensionsFingerprint: null,
    });
  });

  it('工具不在产物里', async () => {
    const observation = await observe({ tool: 'no-such-tool' });
    expect(observation.status).toBe('definition_not_found');
    expect(observation.tool).toBe('no-such-tool');
  });

  it('老链路根本没带 tool(受理参数里 tool 可选)', async () => {
    const observation = await observe({ tool: undefined });
    expect(observation.status).toBe('definition_not_found');
    expect(observation.tool).toBeNull();
  });

  it('调用方塞了自由文本当 tool:观测里的 tool 收敛成 null,原串不进日志', async () => {
    const freeText =
      'create-video {"prompt":"ocean sunrise","url":"https://x?X-Amz-Signature=abc"}';
    const observation = await observe({ tool: freeText });

    expect(observation.status).toBe('definition_not_found');
    expect(observation.tool).toBeNull();
    const serialized = JSON.stringify(observation);
    expect(serialized).not.toContain('ocean sunrise');
    expect(serialized).not.toContain('X-Amz-Signature');
  });

  it('超长但字符合法的 tool 同样被挡在 64 字符外', async () => {
    const observation = await observe({ tool: 'a'.repeat(65) });
    expect(observation.tool).toBeNull();
    expect(observation.status).toBe('definition_not_found');
  });

  it('能力不在这条绑定的 capabilityRules 里', async () => {
    const observation = await observe({ capability: 'video.i2v' });
    expect(observation.status).toBe('definition_not_found');
    expect(observation.capability).toBe('video.i2v');
  });
});

describe('buildShadowPricingObservation — 找不到规则', () => {
  it('这个模型/工具/能力一条规则都没有 → pricingVersion 无从谈起', async () => {
    const artifact = cloneArtifact();
    createVideoOf(artifact).pricingRules = [];

    const observation = await observe({}, artifact);
    expect(observation.status).toBe('rule_not_found');
    expect(observation.pricingVersion).toBeNull();
    expect(observation.v2FinalCredits).toBeNull();
  });

  it('有规则但一条都命中不了(挡位取值在规则外)', async () => {
    const artifact = cloneArtifact();
    const tool = createVideoOf(artifact);
    tool.pricingRules = tool.pricingRules.map((rule) => ({
      ...rule,
      when: { op: 'eq', dimension: 'mode', value: 'turbo' },
    }));

    const observation = await observe({}, artifact);
    expect(observation.status).toBe('rule_not_found');
    // 版本仍取得到(规则在,只是没命中),维度也确实抽出来了。
    expect(observation.pricingVersion).toBe('pilot-v1');
    expect(observation.dimensionsFingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('同优先级两条同时命中 → 歧义也归到 rule_not_found(绝不挑一条)', async () => {
    const artifact = cloneArtifact();
    const tool = createVideoOf(artifact);
    const [first] = tool.pricingRules;
    tool.pricingRules = [first, { ...first, ruleId: `${first.ruleId}-twin` }];

    const observation = await observe({}, artifact);
    expect(observation.status).toBe('rule_not_found');
    expect(observation.v2FinalCredits).toBeNull();
  });
});

describe('buildShadowPricingObservation — 维度不合法', () => {
  it.each([
    ['档位不在 options 里', { resolution: '8k' }],
    ['数字被序列化成字符串(fal 方言最常见的一种)', { duration: '5' }],
    ['未知模式', { mode: 'turbo' }],
    ['时长越界', { duration: 999 }],
    ['时长不是整数', { duration: 5.5 }],
  ])('%s', async (_label, patch) => {
    const observation = await observe({ normalizedInput: legacyInput(patch) });
    expect(observation.status).toBe('invalid_dimensions');
    expect(observation.v2FinalCredits).toBeNull();
    expect(observation.deltaCredits).toBeNull();
    // 抽维度就失败了,指纹无从生成 —— 不能拿半份维度冒充一份。
    expect(observation.dimensionsFingerprint).toBeNull();
  });

  it('输入根本不是对象时不按「全部取默认」蒙一个价', async () => {
    const observation = await observe({ normalizedInput: 'not an object' });
    expect(observation.status).toBe('invalid_dimensions');
    expect(observation.v2FinalCredits).toBeNull();
  });
});

describe('buildShadowPricingObservation — 求值本身炸了', () => {
  it('产物结构坏掉(server.tools 不是数组)', async () => {
    const broken = {
      definitionVersion: 'pilot-v1',
      server: { tools: 'not-an-array' },
    } as unknown as CompiledDefinitionArtifact;

    const observation = await observe({}, broken);
    expect(observation).toMatchObject({
      event: 'pricing_shadow_v2',
      status: 'evaluation_error',
      canonicalModelId: 'seedance-2.0',
      capability: 'video.t2v',
      v1PriceVersion: 'pv49-seedance-2.0',
      v1Credits: 130,
      v2FinalCredits: null,
      deltaCredits: null,
    });
    // 错误文本与原始输入都不进观测。
    const serialized = JSON.stringify(observation);
    expect(serialized).not.toContain('ocean sunrise');
    expect(serialized).not.toContain('not-an-array');
  });

  it('产物整个是 null', async () => {
    const observation = await observe(
      {},
      null as unknown as CompiledDefinitionArtifact
    );
    expect(observation.status).toBe('evaluation_error');
    expect(observation.definitionVersion).toBeNull();
  });
});
