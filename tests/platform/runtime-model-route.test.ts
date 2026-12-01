/**
 * 深链解析的行为闸 —— `/…/create-video/{slug}` 落到哪。
 *
 * 三件事在这里被钉死:
 *
 *  1. **可见性按受众分**:暗发布受众看 `previewable`,公开受众看 `selectable`。
 *     一个 adapter-required 的模型可以在暗发布面里被预览,但公开受众点它必须
 *     落不到 render —— 否则前端摆出来的东西内核会拒,用户先扣心智再吃报错。
 *  2. **重定向目标只能来自快照**:老链接改判时,回给浏览器的那个 slug 必须是
 *     快照里查出来的默认模型的 slug,永远不是请求里那一段。请求段是用户可控
 *     输入,把它原样拼回 Location 就是开放重定向 / 反射注入的入口。
 *  3. **兜不住就 404**:默认为 null、默认指向快照里不存在的模型、默认的 slug
 *     恰好等于被请求的那一段(会自己转自己)—— 全部 not_found,不猜。
 */
import { describe, expect, it } from 'vitest';

import {
  modelNoticeFromSearchParams,
  resolveRuntimeModelRoute,
} from '@/platform/runtime/model-route';
import type {
  RuntimeCatalogModel,
  RuntimeCatalogSnapshot,
} from '@/shared/contracts/runtime-catalog';
import type {
  CompiledClientModelDefinition,
  CompiledClientToolDefinition,
} from '@/shared/contracts/tool-definition';

/*
 * 夹具只填解析器真读的六个字段。故意**不**造一棵假的编译定义树:解析器碰都不碰
 * 它,造出来只会让读者以为那部分参与了判定。
 */
function catalogModel(
  model: Pick<RuntimeCatalogModel, 'modelId' | 'routeSlug'> &
    Partial<RuntimeCatalogModel>
): RuntimeCatalogModel {
  return {
    displayName: model.routeSlug,
    lifecycle: 'live',
    compatibility: 'native',
    previewable: false,
    selectable: false,
    routeReady: true,
    activePrice: null,
    blockReasons: [],
    definition: undefined as unknown as CompiledClientModelDefinition,
    ...model,
  };
}

/** 三个模型足够铺开全部分支:可选的默认、只可预览的、已退役的。 */
const SELECTABLE = catalogModel({
  modelId: 'seedance-1-pro',
  routeSlug: 'seedance-1-pro',
  previewable: true,
  selectable: true,
});
const PREVIEW_ONLY = catalogModel({
  modelId: 'sora-2-pro',
  routeSlug: 'sora-2-pro',
  compatibility: 'adapter-required',
  previewable: true,
  selectable: false,
});
const RUNTIME_REQUIRED = catalogModel({
  modelId: 'veo-3-1',
  routeSlug: 'veo-3-1',
  compatibility: 'runtime-required',
  previewable: false,
  selectable: false,
});
const RETIRED = catalogModel({
  modelId: 'kling-1-5',
  routeSlug: 'kling-1-5',
  lifecycle: 'retired',
  previewable: false,
  selectable: false,
});

function snapshot(
  overrides: Partial<RuntimeCatalogSnapshot> = {}
): RuntimeCatalogSnapshot {
  return {
    schemaVersion: 1,
    toolId: 'create-video',
    capability: 'video.t2v',
    definitionVersion: 'pilot-v1',
    catalogVersion: 'catalog-hash',
    generatedAt: '2026-08-20T00:00:00.000Z',
    cacheTag: 'runtime-catalog:create-video:pilot-v1',
    defaultModelId: SELECTABLE.modelId,
    defaultPreviewModelId: SELECTABLE.modelId,
    toolDefinition: undefined as unknown as CompiledClientToolDefinition,
    models: [SELECTABLE, PREVIEW_ONLY, RUNTIME_REQUIRED, RETIRED],
    ...overrides,
  };
}

describe('resolveRuntimeModelRoute:命中', () => {
  it('暗发布受众 + previewable → render', () => {
    expect(
      resolveRuntimeModelRoute(snapshot(), 'sora-2-pro', 'shadow')
    ).toEqual({ kind: 'render', modelId: 'sora-2-pro' });
  });

  it('公开受众 + selectable → render', () => {
    expect(
      resolveRuntimeModelRoute(snapshot(), 'seedance-1-pro', 'public')
    ).toEqual({ kind: 'render', modelId: 'seedance-1-pro' });
  });
});

describe('resolveRuntimeModelRoute:改判', () => {
  it('adapter-required 对公开受众不可选 → 不 render,回默认并带 unavailable', () => {
    const resolution = resolveRuntimeModelRoute(
      snapshot(),
      'sora-2-pro',
      'public'
    );
    expect(resolution.kind).not.toBe('render');
    expect(resolution).toEqual({
      kind: 'redirect',
      routeSlug: 'seedance-1-pro',
      notice: 'unavailable',
    });
  });

  it('runtime-required 连暗发布都预览不了 → unavailable', () => {
    expect(resolveRuntimeModelRoute(snapshot(), 'veo-3-1', 'shadow')).toEqual({
      kind: 'redirect',
      routeSlug: 'seedance-1-pro',
      notice: 'unavailable',
    });
  });

  it('已退役 → 老链接不 404,带 retired 提示转默认', () => {
    expect(resolveRuntimeModelRoute(snapshot(), 'kling-1-5', 'shadow')).toEqual({
      kind: 'redirect',
      routeSlug: 'seedance-1-pro',
      notice: 'retired',
    });
  });

  it('两条受众各取各的默认', () => {
    const twoDefaults = snapshot({
      defaultModelId: SELECTABLE.modelId,
      defaultPreviewModelId: PREVIEW_ONLY.modelId,
    });
    expect(
      resolveRuntimeModelRoute(twoDefaults, 'kling-1-5', 'shadow')
    ).toEqual({
      kind: 'redirect',
      routeSlug: 'sora-2-pro',
      notice: 'retired',
    });
    expect(
      resolveRuntimeModelRoute(twoDefaults, 'kling-1-5', 'public')
    ).toEqual({
      kind: 'redirect',
      routeSlug: 'seedance-1-pro',
      notice: 'retired',
    });
  });
});

describe('resolveRuntimeModelRoute:兜不住就 404', () => {
  it('slug 不在快照里 → not_found(且不做任何归一化)', () => {
    expect(resolveRuntimeModelRoute(snapshot(), 'nope', 'shadow')).toEqual({
      kind: 'not_found',
    });
    // 大小写/首尾空白都不算命中 —— 归一化会让「同一个模型两条 URL」成立。
    expect(
      resolveRuntimeModelRoute(snapshot(), 'Seedance-1-Pro', 'public')
    ).toEqual({ kind: 'not_found' });
    expect(
      resolveRuntimeModelRoute(snapshot(), ' seedance-1-pro ', 'public')
    ).toEqual({ kind: 'not_found' });
  });

  it('该受众没有可用默认 → not_found', () => {
    const noDefault = snapshot({
      defaultModelId: null,
      defaultPreviewModelId: null,
    });
    expect(resolveRuntimeModelRoute(noDefault, 'kling-1-5', 'shadow')).toEqual({
      kind: 'not_found',
    });
    expect(resolveRuntimeModelRoute(noDefault, 'kling-1-5', 'public')).toEqual({
      kind: 'not_found',
    });
  });

  it('默认指向快照里没有的模型 → not_found(不凭 id 猜 slug)', () => {
    const dangling = snapshot({
      defaultModelId: 'model-that-left',
      defaultPreviewModelId: 'model-that-left',
    });
    expect(resolveRuntimeModelRoute(dangling, 'kling-1-5', 'shadow')).toEqual({
      kind: 'not_found',
    });
  });

  it('默认模型自己不可用 → 不自转自(死循环闸)', () => {
    /* 默认还指着 seedance,但它已被下架:转过去只会再判一次、再转一次。 */
    const brokenDefault = snapshot({
      models: [
        catalogModel({
          modelId: 'seedance-1-pro',
          routeSlug: 'seedance-1-pro',
          previewable: false,
          selectable: false,
        }),
        RETIRED,
      ],
    });
    expect(
      resolveRuntimeModelRoute(brokenDefault, 'seedance-1-pro', 'shadow')
    ).toEqual({ kind: 'not_found' });
  });
});

describe('resolveRuntimeModelRoute:重定向目标不含用户输入', () => {
  it('请求段再怎么像 URL,回出去的也只是快照里的 slug', () => {
    const hostile = '//evil.example.com/%2e%2e';
    const withHostileRow = snapshot({
      models: [SELECTABLE, catalogModel({ modelId: 'ghost', routeSlug: hostile })],
    });

    const resolution = resolveRuntimeModelRoute(
      withHostileRow,
      hostile,
      'public'
    );

    expect(resolution).toEqual({
      kind: 'redirect',
      routeSlug: 'seedance-1-pro',
      notice: 'unavailable',
    });
    expect(JSON.stringify(resolution)).not.toContain('evil.example.com');
  });

  it('未命中的用户输入绝不会出现在返回值里', () => {
    const resolution = resolveRuntimeModelRoute(
      snapshot(),
      'https://evil.example.com/x',
      'shadow'
    );
    expect(resolution).toEqual({ kind: 'not_found' });
    expect(JSON.stringify(resolution)).not.toContain('evil');
  });
});

/**
 * `?model_notice=` 是 URL 上的查询串 —— 用户可控,而它最终会被渲染成一句面向
 * 用户的话。所以这里是白名单,不是校验:认得出的两个值原样过,别的一律
 * `undefined`(连「未知提示」都不显示)。
 */
describe('modelNoticeFromSearchParams', () => {
  it('白名单里的两个值原样过', () => {
    expect(modelNoticeFromSearchParams('retired')).toBe('retired');
    expect(modelNoticeFromSearchParams('unavailable')).toBe('unavailable');
  });

  it('没带、空串、别的词 → undefined', () => {
    expect(modelNoticeFromSearchParams(undefined)).toBeUndefined();
    expect(modelNoticeFromSearchParams('')).toBeUndefined();
    expect(modelNoticeFromSearchParams('deprecated')).toBeUndefined();
    // 归一化会让白名单变宽:大小写/空白都不认。
    expect(modelNoticeFromSearchParams('Retired')).toBeUndefined();
    expect(modelNoticeFromSearchParams(' retired ')).toBeUndefined();
  });

  it('注入形态的字符串一个都不认', () => {
    for (const hostile of [
      '<script>alert(1)</script>',
      'retired<img src=x onerror=alert(1)>',
      'javascript:alert(1)',
      '__proto__',
    ]) {
      expect(modelNoticeFromSearchParams(hostile)).toBeUndefined();
    }
  });

  it('数组形态(`?model_notice=a&model_notice=b`)一律不认', () => {
    // 参数被重复投毒时,取第一个还是取最后一个都只是在猜。
    expect(modelNoticeFromSearchParams(['retired'])).toBeUndefined();
    expect(
      modelNoticeFromSearchParams(['retired', 'unavailable'])
    ).toBeUndefined();
    expect(modelNoticeFromSearchParams([])).toBeUndefined();
  });
});
