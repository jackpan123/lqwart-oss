import { describe, expect, it } from 'vitest';

import { falManifest } from '@/extensions/ai/fal/manifest';
import { modalManifest } from '@/extensions/ai/modal/manifest';
import {
  missingCredentialEnvs,
  resolveProviderApiKey,
  resolveProviderBaseUrl,
} from '@/platform/kernel/provider-manifest';
import {
  apiKeyFor,
  baseUrlFor,
  providerRegistryDrift,
} from '../../services/platform-executor/src/adapters';

const env = (values: Record<string, string>): NodeJS.ProcessEnv =>
  values as NodeJS.ProcessEnv;

describe('apiKeyFor 与旧 switch 行为等价', () => {
  it('openrouter 读 OPENROUTER_API_KEY', () => {
    expect(apiKeyFor('openrouter', env({ OPENROUTER_API_KEY: 'or-1' }))).toBe(
      'or-1'
    );
    expect(apiKeyFor('openrouter', env({}))).toBeUndefined();
  });

  it('fal 读 FAL_API_KEY', () => {
    expect(apiKeyFor('fal', env({ FAL_API_KEY: 'fal-1' }))).toBe('fal-1');
    expect(apiKeyFor('fal', env({}))).toBeUndefined();
  });

  it('stub 无需 env,恒返回定值(无外呼,任意非空即过派发门)', () => {
    expect(apiKeyFor('stub', env({}))).toBe('stub-key');
  });

  it('modal 双 env 合成 "id:secret",任一缺失即 undefined', () => {
    expect(
      apiKeyFor('modal', env({ MODAL_KEY: 'wk-1', MODAL_SECRET: 's-1' }))
    ).toBe('wk-1:s-1');
    expect(apiKeyFor('modal', env({ MODAL_KEY: 'wk-1' }))).toBeUndefined();
    expect(apiKeyFor('modal', env({ MODAL_SECRET: 's-1' }))).toBeUndefined();
  });

  it('未登记的 slug 返回 undefined —— 这就是 PROVIDER_NOT_IMPLEMENTED 的密钥面', () => {
    expect(apiKeyFor('not-a-provider', env({ NOT_A_PROVIDER_API_KEY: 'x' }))).toBeUndefined();
    expect(apiKeyFor('', env({}))).toBeUndefined();
  });

  it('官方直连供应商(ADR 0006)读各自的主名 env', () => {
    expect(apiKeyFor('google', env({ GEMINI_API_KEY: 'g-1' }))).toBe('g-1');
    expect(apiKeyFor('xai', env({ XAI_API_KEY: 'x-1' }))).toBe('x-1');
    expect(apiKeyFor('openai', env({ OPENAI_API_KEY: 'o-1' }))).toBe('o-1');
    expect(apiKeyFor('reve', env({ REVE_API_KEY: 'r-1' }))).toBe('r-1');
    // Reve 双名史:REVE_API_TOKEN 作别名兜底(与 fal 的 FAL_KEY 同款)。
    expect(apiKeyFor('reve', env({ REVE_API_TOKEN: 'r-2' }))).toBe('r-2');
    expect(apiKeyFor('google', env({}))).toBeUndefined();
  });

  it('空串与未设置等价(派发门判的是 !apiKey)', () => {
    expect(apiKeyFor('fal', env({ FAL_API_KEY: '' }))).toBeUndefined();
    expect(
      apiKeyFor('modal', env({ MODAL_KEY: 'wk-1', MODAL_SECRET: '' }))
    ).toBeUndefined();
  });
});

describe('baseUrlFor', () => {
  it('只有 modal 声明了 baseUrlEnv', () => {
    expect(baseUrlFor('modal', env({ MODAL_BASE_URL: 'https://m.run' }))).toBe(
      'https://m.run'
    );
    expect(baseUrlFor('modal', env({}))).toBeUndefined();
    expect(baseUrlFor('modal', env({ MODAL_BASE_URL: '' }))).toBeUndefined();
  });

  it('fal / openrouter 用硬编码公网基址,恒 undefined', () => {
    expect(baseUrlFor('fal', env({ MODAL_BASE_URL: 'https://m.run' }))).toBeUndefined();
    expect(baseUrlFor('openrouter', env({}))).toBeUndefined();
  });
});

describe('历史变量名别名', () => {
  it('fal 主名缺失时回落到 Worker 面的历史名 FAL_KEY', () => {
    expect(resolveProviderApiKey(falManifest, env({ FAL_KEY: 'legacy' }))).toBe(
      'legacy'
    );
  });

  it('两个都在时主名优先', () => {
    expect(
      resolveProviderApiKey(
        falManifest,
        env({ FAL_API_KEY: 'primary', FAL_KEY: 'legacy' })
      )
    ).toBe('primary');
  });

  it('别名有值即不算缺 —— 部署窗口里不会误报未配置', () => {
    expect(missingCredentialEnvs(falManifest, env({ FAL_KEY: 'legacy' }))).toEqual(
      []
    );
  });
});

describe('missingCredentialEnvs 只吐变量名', () => {
  it('缺失时返回主名,不返回值', () => {
    expect(missingCredentialEnvs(falManifest, env({}))).toEqual(['FAL_API_KEY']);
    expect(missingCredentialEnvs(modalManifest, env({ MODAL_KEY: 'wk-1' }))).toEqual([
      'MODAL_SECRET',
    ]);
  });

  it('配齐后为空', () => {
    expect(
      missingCredentialEnvs(
        modalManifest,
        env({ MODAL_KEY: 'wk-1', MODAL_SECRET: 's-1' })
      )
    ).toEqual([]);
  });

  it('baseUrlEnv 不参与必填判定(它不是凭据)', () => {
    expect(
      missingCredentialEnvs(
        modalManifest,
        env({ MODAL_KEY: 'wk-1', MODAL_SECRET: 's-1' })
      )
    ).toEqual([]);
    expect(
      resolveProviderBaseUrl(
        modalManifest,
        env({ MODAL_KEY: 'wk-1', MODAL_SECRET: 's-1' })
      )
    ).toBeUndefined();
  });
});

describe('名录一致性', () => {
  /**
   * manifest 名录与两张适配器表必须同增同减。这条红了通常是新增供应商时
   * 只登记了一半 —— 生产表现是「registry 有路由但派发必失败」。
   */
  it('无漂移', () => {
    expect(providerRegistryDrift()).toEqual([]);
  });

  it('modal 只声明 async —— 这是它让图像也走异步车道的判据,不是笔误', () => {
    expect(modalManifest.lanes).toEqual(['async']);
  });
});
