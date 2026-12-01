/**
 * 纯投影层的行为闸 —— 「前端摆出来的 = 内核会受理的」这句话在这里被钉死。
 *
 * 用**自造的**编译产物而不是真 pilot:pilot 会随定义演进(seedance 现在是
 * runtime-required,Task 10 之后变 adapter-required),拿它当夹具等于让本文件
 * 随别人的进度红绿闪。这里要验的是投影规则本身,夹具越小越诚实。
 */
import { describe, expect, it } from 'vitest';

import {
  projectRuntimeCatalog,
  runtimeCatalogCacheTags,
  type RuntimeCatalogRows,
} from '@/platform/runtime/catalog';
import type {
  CompiledClientModelDefinition,
  CompiledClientToolDefinition,
  DefinitionCompatibilityStatus,
  FieldDefinition,
  ModelDefinition,
  ModelToolBinding,
  ToolDefinition,
} from '@/shared/contracts/tool-definition';

const TOOL_ID = 'create-video';
const CAPABILITY = 'video.t2v';
/**
 * 两个版本号**故意不同**,与真 pilot 一致:产物级版本是快照身份
 * (definitionVersion / cacheTag / 哈希都取它),工具定义自己的版本是另一回事。
 * 夹具里若把两者写成同一个字符串,「取错了哪一个」这种 bug 就永远测不出来。
 */
const ARTIFACT_DEFINITION_VERSION = 'pilot-v1';
const TOOL_DEFINITION_VERSION = '2026-08-20';
const NOW = new Date('2026-08-20T00:00:00.000Z');

/* ------------------------------------------------------------------ *
 * 夹具
 * ------------------------------------------------------------------ */

function promptField(): FieldDefinition {
  return {
    id: 'prompt',
    label: 'Prompt',
    paramKey: 'prompt',
    rendererKey: 'prompt-input',
    fallbackRendererKey: 'text-input',
    resetPolicy: 'retain',
    retainWhenHidden: true,
    pricingOnly: false,
    kind: 'prompt',
    defaultValue: '',
    minLength: 0,
    maxLength: 2000,
  };
}

function binding(bindingId: string): ModelToolBinding {
  return {
    bindingId,
    toolId: TOOL_ID,
    capabilityRules: [{ capability: CAPABILITY }],
    fieldIds: ['prompt'],
    command: { passthroughUnknown: false, bindings: [], drop: [] },
    pricingDimensions: [],
  };
}

function compiledModel(
  canonicalModelId: string,
  displayName: string,
  referenceSlug: string,
  compatibility: DefinitionCompatibilityStatus,
  bindingId: string
): CompiledClientModelDefinition {
  const bound = binding(bindingId);
  const definition: ModelDefinition = {
    definitionVersion: TOOL_DEFINITION_VERSION,
    canonicalModelId,
    referenceSlugs: [referenceSlug],
    display: {
      name: displayName,
      description: '',
      badges: [],
      flags: [],
      order: 0,
    },
    mediaType: 'video',
    capabilities: [CAPABILITY],
    optionSets: {},
    modelValues: {},
    bindings: [bound],
  };
  return { definition, binding: bound, compatibility };
}

const seedance = () =>
  compiledModel(
    'seedance-2.0',
    'Seedance 2.0',
    'byte-plus-seedance-2',
    'adapter-required',
    'seedance-2-0-create-video'
  );

const blocked = () =>
  compiledModel(
    'blocked-model',
    'Blocked Model',
    'blocked-model-preview',
    'native',
    'blocked-model-create-video'
  );

const ready = () =>
  compiledModel(
    'ready-model',
    'Ready Model',
    'ready-model-preview',
    'native',
    'ready-model-create-video'
  );

function toolDefinition(
  models: CompiledClientModelDefinition[],
  defaultModelRef = 'seedance-2.0'
): CompiledClientToolDefinition {
  const tool: ToolDefinition = {
    definitionVersion: TOOL_DEFINITION_VERSION,
    toolId: TOOL_ID,
    route: {
      family: 'suite',
      slug: 'create-video',
      modelSegment: true,
      compatibilitySlugs: [],
    },
    title: 'Create Video',
    capabilities: [CAPABILITY],
    selector: {
      selectorId: 'create-video-model',
      defaultModelRef,
      virtualModels: [],
    },
    fields: [promptField()],
    layout: {
      shell: 'video-workbench-v1',
      sections: [{ id: 'main', slot: 'primary', fieldIds: ['prompt'] }],
    },
    rendererKeys: ['prompt-input'],
  };
  return { tool, models, pricingRules: [] };
}

type ModelRow = RuntimeCatalogRows['models'][number];
type PriceRow = RuntimeCatalogRows['prices'][number];
type RouteRow = RuntimeCatalogRows['routes'][number];

function modelRow(id: string, patch: Partial<ModelRow> = {}): ModelRow {
  return {
    id,
    // registry 的名字**故意**与定义里的不同:投影必须取定义那份(UI 对齐)。
    displayName: `${id} (registry)`,
    status: 'live',
    capabilities: '{"t2v":true}',
    ...patch,
  };
}

function priceRow(
  id: string,
  canonicalModelId: string,
  credits: number,
  effectiveAt: string,
  unit = 'second'
): PriceRow {
  return {
    id,
    canonicalModelId,
    credits,
    unit,
    effectiveAt: new Date(effectiveAt),
  };
}

function routeRow(
  id: string,
  canonicalModelId: string,
  patch: Partial<RouteRow> = {}
): RouteRow {
  return {
    id,
    canonicalModelId,
    providerSlug: 'fal',
    constraints: '["t2v"]',
    priority: 50,
    enabled: true,
    ...patch,
  };
}

/** 基线名录:seedance 全绿(只差定义),blocked-model 只有一条未来价。 */
function baseRows(patch: Partial<RuntimeCatalogRows> = {}): RuntimeCatalogRows {
  return {
    models: [modelRow('seedance-2.0'), modelRow('blocked-model')],
    prices: [
      priceRow('price-seedance-current', 'seedance-2.0', 80, '2026-08-01'),
      priceRow('price-seedance-future', 'seedance-2.0', 120, '2026-09-01'),
      priceRow('price-blocked-future', 'blocked-model', 40, '2026-09-01'),
    ],
    routes: [
      routeRow('route-seedance-fal', 'seedance-2.0'),
      routeRow('route-blocked-fal', 'blocked-model'),
    ],
    overrides: [],
    ...patch,
  };
}

const project = (
  definition: CompiledClientToolDefinition,
  rows: RuntimeCatalogRows,
  options: {
    now?: Date;
    generatedAt?: Date;
    capability?: string;
    definitionVersion?: string;
  } = {}
) =>
  projectRuntimeCatalog(definition, rows, {
    now: NOW,
    definitionVersion: ARTIFACT_DEFINITION_VERSION,
    ...options,
  });

/* ------------------------------------------------------------------ *
 * 内核同序
 * ------------------------------------------------------------------ */

describe('projectRuntimeCatalog — Kernel-equivalent verdicts', () => {
  it('mirrors the Kernel selection order for the pilot pair', async () => {
    const snapshot = await project(
      toolDefinition([seedance(), blocked()]),
      baseRows()
    );

    expect(
      snapshot.models.map(
        ({ modelId, previewable, selectable, blockReasons }) => ({
          modelId,
          previewable,
          selectable,
          blockReasons,
        })
      )
    ).toEqual([
      {
        modelId: 'seedance-2.0',
        previewable: true,
        selectable: false,
        blockReasons: ['DEFINITION_INCOMPATIBLE'],
      },
      {
        modelId: 'blocked-model',
        previewable: true,
        selectable: false,
        blockReasons: ['NO_ACTIVE_PRICE'],
      },
    ]);
  });

  it('stamps a client-safe snapshot header', async () => {
    const definition = toolDefinition([seedance(), blocked()]);
    const snapshot = await project(definition, baseRows(), {
      generatedAt: new Date('2026-08-20T12:34:56.000Z'),
    });

    expect(snapshot.schemaVersion).toBe(1);
    expect(snapshot.toolId).toBe(TOOL_ID);
    expect(snapshot.capability).toBe(CAPABILITY);
    expect(snapshot.definitionVersion).toBe(ARTIFACT_DEFINITION_VERSION);
    expect(snapshot.generatedAt).toBe('2026-08-20T12:34:56.000Z');
    expect(snapshot.cacheTag).toBe(
      'runtime-catalog:create-video:pilot-v1'
    );
    expect(snapshot.toolDefinition).toEqual(definition);
    expect(snapshot.catalogVersion).toMatch(/^[0-9a-f]{64}$/);
  });

  it('takes snapshot identity from the artifact version, never from tool.definitionVersion', async () => {
    const definition = toolDefinition([seedance(), blocked()]);
    // 夹具里工具自己的版本是 2026-08-20 —— 取错了这里就会显出来。
    expect(definition.tool.definitionVersion).toBe(TOOL_DEFINITION_VERSION);

    const snapshot = await project(definition, baseRows());

    expect(snapshot.definitionVersion).toBe(ARTIFACT_DEFINITION_VERSION);
    expect(snapshot.cacheTag).toBe(
      `runtime-catalog:create-video:${ARTIFACT_DEFINITION_VERSION}`
    );
    expect(snapshot.cacheTag).not.toContain(TOOL_DEFINITION_VERSION);
    // 工具定义自己的版本原样留在产物里,只是不当身份用。
    expect(snapshot.toolDefinition.tool.definitionVersion).toBe(
      TOOL_DEFINITION_VERSION
    );
  });

  it('rehashes when the artifact version changes even though every verdict is identical', async () => {
    const definition = toolDefinition([seedance(), blocked()]);
    const first = await project(definition, baseRows());
    const second = await project(definition, baseRows(), {
      definitionVersion: 'house-pilot-v2',
    });

    expect(second.catalogVersion).not.toBe(first.catalogVersion);
    expect(second.models).toEqual(first.models);
    expect(second.cacheTag).toBe('runtime-catalog:create-video:house-pilot-v2');
  });

  it('defaults generatedAt to now and reads the capability off the unconditional binding rule', async () => {
    const snapshot = await project(toolDefinition([seedance()]), baseRows());
    expect(snapshot.generatedAt).toBe(NOW.toISOString());
    expect(snapshot.capability).toBe(CAPABILITY);
  });

  it('accepts an explicit capability for pools that diverge from the binding', async () => {
    const snapshot = await project(toolDefinition([seedance()]), baseRows(), {
      capability: 'video.i2v',
    });
    expect(snapshot.capability).toBe('video.i2v');
    // 路由 constraints 是 ["t2v"] —— 换成 i2v 池就没有可执行路由了。
    expect(snapshot.models[0].blockReasons).toContain('NO_ENABLED_ROUTE');
  });

  it('shows the definition display name, not the registry one', async () => {
    const snapshot = await project(toolDefinition([seedance()]), baseRows());
    expect(snapshot.models[0].displayName).toBe('Seedance 2.0');
    expect(snapshot.models[0].routeSlug).toBe('byte-plus-seedance-2');
    expect(snapshot.models[0].definition).toEqual(seedance());
  });

  it('falls back to the model id when a definition ships no reference slug', async () => {
    // 契约允许 referenceSlugs 为空数组;routeSlug 是 string,不能是 undefined
    // —— 否则深链解析拿到的会是字面量 "undefined" 那种查半天的坑。
    const slugless = seedance();
    slugless.definition.referenceSlugs = [];

    const snapshot = await project(toolDefinition([slugless]), baseRows());

    expect(snapshot.models[0].routeSlug).toBe('seedance-2.0');
  });
});

/* ------------------------------------------------------------------ *
 * 价:现行 vs 未来
 * ------------------------------------------------------------------ */

describe('projectRuntimeCatalog — active price', () => {
  it('pins the newest effective version and ignores a future one', async () => {
    const snapshot = await project(toolDefinition([seedance()]), baseRows());

    expect(snapshot.models[0].activePrice).toEqual({
      priceVersionId: 'price-seedance-current',
      credits: 80,
      unit: 'second',
      effectiveAt: '2026-08-01T00:00:00.000Z',
    });
  });

  it('prefers the later of two already-effective versions', async () => {
    const snapshot = await project(
      toolDefinition([seedance()]),
      baseRows({
        prices: [
          priceRow('price-old', 'seedance-2.0', 60, '2026-07-01'),
          priceRow('price-new', 'seedance-2.0', 80, '2026-08-01'),
        ],
      })
    );

    expect(snapshot.models[0].activePrice?.priceVersionId).toBe('price-new');
  });

  it('treats a price effective exactly at now as active', async () => {
    const snapshot = await project(
      toolDefinition([ready()], 'ready-model'),
      baseRows({
        models: [modelRow('ready-model')],
        prices: [
          priceRow('price-boundary', 'ready-model', 30, NOW.toISOString()),
        ],
        routes: [routeRow('route-ready-fal', 'ready-model')],
      })
    );

    expect(snapshot.models[0].activePrice?.priceVersionId).toBe(
      'price-boundary'
    );
    expect(snapshot.models[0].selectable).toBe(true);
  });

  it('reports NO_ACTIVE_PRICE with a null price when only a future version exists', async () => {
    const snapshot = await project(
      toolDefinition([blocked()], 'blocked-model'),
      baseRows()
    );

    expect(snapshot.models[0].activePrice).toBeNull();
    expect(snapshot.models[0].blockReasons).toEqual(['NO_ACTIVE_PRICE']);
    expect(snapshot.models[0].previewable).toBe(true);
    expect(snapshot.models[0].selectable).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * 能力声明闸(内核 S9 同款)
 * ------------------------------------------------------------------ */

describe('projectRuntimeCatalog — capability declarations', () => {
  const readyRows = (capabilities: string | null): RuntimeCatalogRows =>
    baseRows({
      models: [modelRow('ready-model', { capabilities })],
      prices: [priceRow('price-ready', 'ready-model', 30, '2026-08-01')],
      routes: [
        routeRow('route-ready-fal', 'ready-model', { constraints: null }),
      ],
    });

  it('blocks a lane the model explicitly declares false', async () => {
    const snapshot = await project(
      toolDefinition([ready()], 'ready-model'),
      readyRows('{"t2v":false,"i2v":true}')
    );

    expect(snapshot.models[0].blockReasons).toEqual(['CAPABILITY_UNSUPPORTED']);
    // 路由 constraints 为 null(不限)所以路由是通的 —— 唯一拦住它的是声明。
    expect(snapshot.models[0].routeReady).toBe(true);
    expect(snapshot.models[0].selectable).toBe(false);
  });

  it('blocks a known lane the model never declares', async () => {
    const snapshot = await project(
      toolDefinition([ready()], 'ready-model'),
      readyRows('{"i2v":true}')
    );

    expect(snapshot.models[0].blockReasons).toEqual(['CAPABILITY_UNSUPPORTED']);
    expect(snapshot.models[0].selectable).toBe(false);
  });

  it('passes an unknown lane that is simply absent', async () => {
    const snapshot = await project(
      toolDefinition([ready()], 'ready-model'),
      readyRows('{"i2v":true}'),
      { capability: 'video.upscale' }
    );

    expect(snapshot.models[0].blockReasons).toEqual([]);
    expect(snapshot.models[0].selectable).toBe(true);
  });

  it('blocks a known lane declared as a JSON array, exactly like the Kernel', async () => {
    /*
     * registry 里若有人把 capabilities 写成 `["t2v"]` 而不是 `{"t2v":true}`,
     * 内核会拒:它解析完直接用 `in`,而 `'t2v' in ['t2v']` 恒 false → 已知 lane
     * 声明缺失 → CAPABILITY_UNSUPPORTED。快照必须跟着拒 —— 放行就比内核松,
     * 面板会摆出一个提交必被拒的模型。
     */
    const snapshot = await project(
      toolDefinition([ready()], 'ready-model'),
      readyRows('["t2v"]')
    );

    expect(snapshot.models[0].blockReasons).toEqual(['CAPABILITY_UNSUPPORTED']);
    expect(snapshot.models[0].routeReady).toBe(true);
    expect(snapshot.models[0].selectable).toBe(false);
  });

  it('passes an unknown lane against an array declaration, exactly like the Kernel', async () => {
    const snapshot = await project(
      toolDefinition([ready()], 'ready-model'),
      readyRows('["t2v"]'),
      { capability: 'video.upscale' }
    );

    expect(snapshot.models[0].blockReasons).toEqual([]);
    expect(snapshot.models[0].selectable).toBe(true);
  });

  it('passes scalar capability JSON, which the Kernel swallows as a TypeError', async () => {
    for (const raw of ['5', '"t2v"', 'true', 'null']) {
      const snapshot = await project(
        toolDefinition([ready()], 'ready-model'),
        readyRows(raw)
      );
      expect(snapshot.models[0].blockReasons).toEqual([]);
      expect(snapshot.models[0].selectable).toBe(true);
    }
  });

  it('passes malformed and absent capability JSON instead of failing closed', async () => {
    const malformed = await project(
      toolDefinition([ready()], 'ready-model'),
      readyRows('{ not json')
    );
    const absent = await project(
      toolDefinition([ready()], 'ready-model'),
      readyRows(null)
    );

    expect(malformed.models[0].blockReasons).toEqual([]);
    expect(malformed.models[0].selectable).toBe(true);
    expect(absent.models[0].blockReasons).toEqual([]);
    expect(absent.models[0].selectable).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * 生命周期
 * ------------------------------------------------------------------ */

describe('projectRuntimeCatalog — lifecycle', () => {
  it('maps hidden to draft and keeps it listed but not previewable', async () => {
    const snapshot = await project(
      toolDefinition([ready()], 'ready-model'),
      baseRows({
        models: [modelRow('ready-model', { status: 'hidden' })],
        prices: [priceRow('price-ready', 'ready-model', 30, '2026-08-01')],
        routes: [routeRow('route-ready-fal', 'ready-model')],
      })
    );

    expect(snapshot.models[0].lifecycle).toBe('draft');
    expect(snapshot.models[0].blockReasons).toEqual(['MODEL_NOT_LIVE']);
    expect(snapshot.models[0].previewable).toBe(false);
    expect(snapshot.models[0].selectable).toBe(false);
  });

  it('maps deprecated to retired and keeps the row so deep links can redirect', async () => {
    const snapshot = await project(
      toolDefinition([ready()], 'ready-model'),
      baseRows({
        models: [modelRow('ready-model', { status: 'deprecated' })],
        prices: [priceRow('price-ready', 'ready-model', 30, '2026-08-01')],
        routes: [routeRow('route-ready-fal', 'ready-model')],
      })
    );

    expect(snapshot.models.map((model) => model.modelId)).toEqual([
      'ready-model',
    ]);
    expect(snapshot.models[0].lifecycle).toBe('retired');
    expect(snapshot.models[0].blockReasons).toEqual(['MODEL_NOT_LIVE']);
    expect(snapshot.models[0].previewable).toBe(false);
  });

  it('marks a model with no registry row draft/MODEL_NOT_FOUND and keeps diagnosing', async () => {
    const snapshot = await project(
      toolDefinition([ready()], 'ready-model'),
      baseRows({ models: [], prices: [], routes: [] })
    );

    expect(snapshot.models[0].lifecycle).toBe('draft');
    expect(snapshot.models[0].blockReasons).toEqual([
      'MODEL_NOT_FOUND',
      'NO_ACTIVE_PRICE',
      'NO_ENABLED_ROUTE',
    ]);
    expect(snapshot.models[0].previewable).toBe(false);
    expect(snapshot.models[0].activePrice).toBeNull();
  });

  it('lists every applicable reason in Kernel order', async () => {
    const snapshot = await project(
      toolDefinition([seedance()]),
      baseRows({
        models: [modelRow('seedance-2.0', { status: 'hidden' })],
        prices: [],
        routes: [],
      })
    );

    expect(snapshot.models[0].blockReasons).toEqual([
      'MODEL_NOT_LIVE',
      'NO_ACTIVE_PRICE',
      'NO_ENABLED_ROUTE',
      'DEFINITION_INCOMPATIBLE',
    ]);
  });
});

/* ------------------------------------------------------------------ *
 * 路由
 * ------------------------------------------------------------------ */

describe('projectRuntimeCatalog — routing', () => {
  const readyTool = () => toolDefinition([ready()], 'ready-model');
  const readyBase = (routes: RouteRow[]): RuntimeCatalogRows =>
    baseRows({
      models: [modelRow('ready-model')],
      prices: [priceRow('price-ready', 'ready-model', 30, '2026-08-01')],
      routes,
    });

  it('resolves the unique top-priority enabled route', async () => {
    const snapshot = await project(
      readyTool(),
      readyBase([
        routeRow('route-primary', 'ready-model', { priority: 50 }),
        routeRow('route-escape', 'ready-model', {
          priority: 100,
          providerSlug: 'openrouter',
        }),
      ])
    );

    expect(snapshot.models[0].routeReady).toBe(true);
    expect(snapshot.models[0].blockReasons).toEqual([]);
    expect(snapshot.models[0].selectable).toBe(true);
  });

  it('reports NO_ENABLED_ROUTE when every route is disabled', async () => {
    const snapshot = await project(
      readyTool(),
      readyBase([routeRow('route-off', 'ready-model', { enabled: false })])
    );

    expect(snapshot.models[0].routeReady).toBe(false);
    expect(snapshot.models[0].blockReasons).toEqual(['NO_ENABLED_ROUTE']);
    expect(snapshot.models[0].selectable).toBe(false);
  });

  it('reports NO_ENABLED_ROUTE when no route serves the capability lane', async () => {
    const snapshot = await project(
      readyTool(),
      readyBase([
        routeRow('route-i2v-only', 'ready-model', { constraints: '["i2v"]' }),
      ])
    );

    expect(snapshot.models[0].blockReasons).toEqual(['NO_ENABLED_ROUTE']);
  });

  it('reports AMBIGUOUS_ENABLED_ROUTES on an equal-priority tie', async () => {
    const snapshot = await project(
      readyTool(),
      readyBase([
        routeRow('route-a', 'ready-model', { priority: 50 }),
        routeRow('route-b', 'ready-model', {
          priority: 50,
          providerSlug: 'openrouter',
        }),
      ])
    );

    expect(snapshot.models[0].routeReady).toBe(false);
    expect(snapshot.models[0].blockReasons).toEqual([
      'AMBIGUOUS_ENABLED_ROUTES',
    ]);
  });

  it('never borrows another model routes', async () => {
    const snapshot = await project(
      readyTool(),
      readyBase([routeRow('route-other', 'someone-else')])
    );

    expect(snapshot.models[0].blockReasons).toEqual(['NO_ENABLED_ROUTE']);
  });
});

/* ------------------------------------------------------------------ *
 * Tool 级供应商覆盖
 * ------------------------------------------------------------------ */

describe('projectRuntimeCatalog — tool provider override', () => {
  const readyTool = () => toolDefinition([ready()], 'ready-model');
  const overrideRows = (
    overrides: RuntimeCatalogRows['overrides']
  ): RuntimeCatalogRows =>
    baseRows({
      models: [modelRow('ready-model')],
      prices: [priceRow('price-ready', 'ready-model', 30, '2026-08-01')],
      routes: [
        routeRow('route-fal', 'ready-model', {
          providerSlug: 'fal',
          priority: 50,
        }),
        routeRow('route-openrouter', 'ready-model', {
          providerSlug: 'openrouter',
          priority: 100,
        }),
      ],
      overrides,
    });

  it('restricts resolution to the pinned provider', async () => {
    const snapshot = await project(
      readyTool(),
      overrideRows([
        {
          toolSlug: TOOL_ID,
          canonicalModelId: 'ready-model',
          providerSlug: 'openrouter',
        },
      ])
    );

    expect(snapshot.models[0].blockReasons).toEqual([]);
    expect(snapshot.models[0].selectable).toBe(true);
  });

  it('refuses to fall back when the pinned provider has no route', async () => {
    const snapshot = await project(
      readyTool(),
      overrideRows([
        {
          toolSlug: TOOL_ID,
          canonicalModelId: 'ready-model',
          providerSlug: 'modal',
        },
      ])
    );

    expect(snapshot.models[0].routeReady).toBe(false);
    expect(snapshot.models[0].blockReasons).toEqual(['NO_ENABLED_ROUTE']);
    expect(snapshot.models[0].selectable).toBe(false);
  });

  it('ignores overrides belonging to another tool or another model', async () => {
    const snapshot = await project(
      readyTool(),
      overrideRows([
        {
          toolSlug: 'create-image',
          canonicalModelId: 'ready-model',
          providerSlug: 'modal',
        },
        {
          toolSlug: TOOL_ID,
          canonicalModelId: 'someone-else',
          providerSlug: 'modal',
        },
      ])
    );

    expect(snapshot.models[0].blockReasons).toEqual([]);
    expect(snapshot.models[0].selectable).toBe(true);
  });

  it('changes the catalog version when the override moves the resolved route', async () => {
    const definition = readyTool();
    const withoutOverride = await project(definition, overrideRows([]));
    const withOverride = await project(
      definition,
      overrideRows([
        {
          toolSlug: TOOL_ID,
          canonicalModelId: 'ready-model',
          providerSlug: 'openrouter',
        },
      ])
    );

    expect(withOverride.catalogVersion).not.toBe(
      withoutOverride.catalogVersion
    );
  });
});

/* ------------------------------------------------------------------ *
 * 定义兼容度
 * ------------------------------------------------------------------ */

describe('projectRuntimeCatalog — definition compatibility', () => {
  const rowsFor = (modelId: string): RuntimeCatalogRows =>
    baseRows({
      models: [modelRow(modelId)],
      prices: [priceRow('price-x', modelId, 30, '2026-08-01')],
      routes: [routeRow('route-x', modelId)],
    });

  const projectCompat = async (
    compatibility: DefinitionCompatibilityStatus
  ) => {
    const model = compiledModel(
      'compat-model',
      'Compat Model',
      'compat-model-preview',
      compatibility,
      'compat-model-create-video'
    );
    const snapshot = await project(
      toolDefinition([model], 'compat-model'),
      rowsFor('compat-model')
    );
    return snapshot.models[0];
  };

  it('previews renderer-required and adapter-required but never selects them', async () => {
    for (const status of ['renderer-required', 'adapter-required'] as const) {
      const model = await projectCompat(status);
      expect(model.compatibility).toBe(status);
      expect(model.previewable).toBe(true);
      expect(model.selectable).toBe(false);
      expect(model.blockReasons).toEqual(['DEFINITION_INCOMPATIBLE']);
      // 名录侧其实全绿 —— 拦住它的只有定义。
      expect(model.routeReady).toBe(true);
      expect(model.activePrice).not.toBeNull();
    }
  });

  it('hides runtime-required and unsupported from preview', async () => {
    for (const status of ['runtime-required', 'unsupported'] as const) {
      const model = await projectCompat(status);
      expect(model.previewable).toBe(false);
      expect(model.selectable).toBe(false);
      expect(model.blockReasons).toEqual(['DEFINITION_INCOMPATIBLE']);
    }
  });

  it('selects a native model whose registry rows are all green', async () => {
    const model = await projectCompat('native');
    expect(model.previewable).toBe(true);
    expect(model.selectable).toBe(true);
    expect(model.blockReasons).toEqual([]);
  });
});

/* ------------------------------------------------------------------ *
 * 默认选中
 * ------------------------------------------------------------------ */

describe('projectRuntimeCatalog — defaults', () => {
  const threeModelRows = (): RuntimeCatalogRows =>
    baseRows({
      models: [
        modelRow('seedance-2.0'),
        modelRow('blocked-model'),
        modelRow('ready-model'),
      ],
      prices: [
        priceRow('price-seedance-current', 'seedance-2.0', 80, '2026-08-01'),
        priceRow('price-blocked-future', 'blocked-model', 40, '2026-09-01'),
        priceRow('price-ready', 'ready-model', 30, '2026-08-01'),
      ],
      routes: [
        routeRow('route-seedance-fal', 'seedance-2.0'),
        routeRow('route-blocked-fal', 'blocked-model'),
        routeRow('route-ready-fal', 'ready-model'),
      ],
    });

  it('falls forward to the first selectable model when the declared default is not', async () => {
    const snapshot = await project(
      toolDefinition([seedance(), blocked(), ready()]),
      threeModelRows()
    );

    expect(snapshot.defaultModelId).toBe('ready-model');
    // 预览默认仍是声明的那个 —— 它 previewable。
    expect(snapshot.defaultPreviewModelId).toBe('seedance-2.0');
  });

  it('honours the declared default when it is selectable', async () => {
    const snapshot = await project(
      toolDefinition([seedance(), blocked(), ready()], 'ready-model'),
      threeModelRows()
    );

    expect(snapshot.defaultModelId).toBe('ready-model');
    expect(snapshot.defaultPreviewModelId).toBe('ready-model');
  });

  it('returns null when nothing is selectable and falls forward for preview', async () => {
    const snapshot = await project(
      toolDefinition([seedance(), blocked()]),
      baseRows()
    );

    expect(snapshot.defaultModelId).toBeNull();
    expect(snapshot.defaultPreviewModelId).toBe('seedance-2.0');
  });

  it('falls forward for preview when the declared default is not previewable', async () => {
    const snapshot = await project(
      toolDefinition([seedance(), blocked()]),
      baseRows({
        models: [
          modelRow('seedance-2.0', { status: 'deprecated' }),
          modelRow('blocked-model'),
        ],
      })
    );

    expect(snapshot.defaultPreviewModelId).toBe('blocked-model');
    expect(snapshot.defaultModelId).toBeNull();
  });

  it('returns null defaults when no model is previewable', async () => {
    const snapshot = await project(
      toolDefinition([seedance(), blocked()]),
      baseRows({ models: [], prices: [], routes: [] })
    );

    expect(snapshot.defaultModelId).toBeNull();
    expect(snapshot.defaultPreviewModelId).toBeNull();
  });
});

/* ------------------------------------------------------------------ *
 * 版本哈希
 * ------------------------------------------------------------------ */

describe('projectRuntimeCatalog — catalogVersion', () => {
  const definition = () => toolDefinition([seedance(), blocked(), ready()]);
  const rows = (): RuntimeCatalogRows =>
    baseRows({
      models: [
        modelRow('seedance-2.0'),
        modelRow('blocked-model'),
        modelRow('ready-model'),
      ],
      prices: [
        priceRow('price-seedance-current', 'seedance-2.0', 80, '2026-08-01'),
        priceRow('price-seedance-future', 'seedance-2.0', 120, '2026-09-01'),
        priceRow('price-blocked-future', 'blocked-model', 40, '2026-09-01'),
        // 两版都已生效 —— 「按行序取第一条」的实现会在正反序下选到不同的价,
        // 这正是下面那条顺序无关性用例要咬住的东西。
        priceRow('price-ready-old', 'ready-model', 50, '2026-07-01'),
        priceRow('price-ready', 'ready-model', 30, '2026-08-01'),
      ],
      routes: [
        routeRow('route-seedance-fal', 'seedance-2.0'),
        routeRow('route-ready-primary', 'ready-model', { priority: 50 }),
        routeRow('route-ready-escape', 'ready-model', {
          priority: 100,
          providerSlug: 'openrouter',
        }),
      ],
    });

  const reversed = (input: RuntimeCatalogRows): RuntimeCatalogRows => ({
    models: [...input.models].reverse(),
    prices: [...input.prices].reverse(),
    routes: [...input.routes].reverse(),
    overrides: [...input.overrides].reverse(),
  });

  it('is identical for the same rows in a different order', async () => {
    const forward = await project(definition(), rows());
    const backward = await project(definition(), reversed(rows()));

    expect(backward.catalogVersion).toBe(forward.catalogVersion);
    expect(backward.models).toEqual(forward.models);
    expect(backward.defaultModelId).toBe(forward.defaultModelId);
  });

  it('keeps the model order of the compiled definition, not of the rows', async () => {
    const backward = await project(definition(), reversed(rows()));
    expect(backward.models.map((model) => model.modelId)).toEqual([
      'seedance-2.0',
      'blocked-model',
      'ready-model',
    ]);
  });

  it('ignores generatedAt', async () => {
    const early = await project(definition(), rows(), {
      generatedAt: new Date('2020-01-01T00:00:00.000Z'),
    });
    const late = await project(definition(), rows(), {
      generatedAt: new Date('2031-01-01T00:00:00.000Z'),
    });

    expect(late.catalogVersion).toBe(early.catalogVersion);
    expect(late.generatedAt).not.toBe(early.generatedAt);
  });

  it('ignores registry columns that never reach the snapshot', async () => {
    const base = await project(definition(), rows());
    const renamed = await project(definition(), {
      ...rows(),
      models: rows().models.map((model) => ({
        ...model,
        displayName: 'renamed in the registry',
      })),
    });

    expect(renamed.catalogVersion).toBe(base.catalogVersion);
  });

  it('changes when the resolved route changes', async () => {
    const base = await project(definition(), rows());
    const swapped = await project(definition(), {
      ...rows(),
      routes: rows().routes.map((route) =>
        route.id === 'route-ready-escape' ? { ...route, priority: 10 } : route
      ),
    });

    expect(swapped.catalogVersion).not.toBe(base.catalogVersion);
    // 换的是**哪条路由赢**,判定完全不变 —— 只有哈希看得见。
    expect(
      swapped.models.map(({ modelId, selectable, blockReasons }) => ({
        modelId,
        selectable,
        blockReasons,
      }))
    ).toEqual(
      base.models.map(({ modelId, selectable, blockReasons }) => ({
        modelId,
        selectable,
        blockReasons,
      }))
    );
  });

  it('changes when the active price version changes', async () => {
    const base = await project(definition(), rows());
    const repriced = await project(definition(), {
      ...rows(),
      prices: [
        ...rows().prices,
        priceRow('price-seedance-newer', 'seedance-2.0', 80, '2026-08-15'),
      ],
    });

    expect(repriced.catalogVersion).not.toBe(base.catalogVersion);
  });

  it('changes when a model definition changes compatibility', async () => {
    const base = await project(definition(), rows());
    const promoted = await project(
      toolDefinition([
        compiledModel(
          'seedance-2.0',
          'Seedance 2.0',
          'byte-plus-seedance-2',
          'native',
          'seedance-2-0-create-video'
        ),
        blocked(),
        ready(),
      ]),
      rows()
    );

    expect(promoted.catalogVersion).not.toBe(base.catalogVersion);
  });
});

/* ------------------------------------------------------------------ *
 * 缓存标签 / 泄露面
 * ------------------------------------------------------------------ */

describe('runtimeCatalogCacheTags', () => {
  it('returns the global tag plus the tool/definition tag', () => {
    expect(runtimeCatalogCacheTags('create-video', 'pilot-v1')).toEqual([
      'runtime-catalog',
      'runtime-catalog:create-video:pilot-v1',
    ]);
  });

  it('agrees with the snapshot cacheTag', async () => {
    const snapshot = await project(toolDefinition([seedance()]), baseRows());
    expect(
      runtimeCatalogCacheTags(snapshot.toolId, snapshot.definitionVersion)
    ).toContain(snapshot.cacheTag);
  });
});

describe('projectRuntimeCatalog — supply-side secrecy', () => {
  it('serializes without any provider, route, or constraint identity', async () => {
    const snapshot = await project(
      toolDefinition([ready()], 'ready-model'),
      baseRows({
        models: [modelRow('ready-model')],
        prices: [priceRow('price-ready', 'ready-model', 30, '2026-08-01')],
        routes: [
          routeRow('route-secret-primary', 'ready-model', {
            providerSlug: 'provider-secret',
            constraints: '["t2v","secret-lane"]',
            priority: 50,
          }),
          routeRow('route-secret-escape', 'ready-model', {
            providerSlug: 'provider-secret-backup',
            priority: 100,
          }),
        ],
        overrides: [
          {
            toolSlug: TOOL_ID,
            canonicalModelId: 'ready-model',
            providerSlug: 'provider-secret',
          },
        ],
      })
    );

    expect(snapshot.models[0].selectable).toBe(true);

    const serialized = JSON.stringify(snapshot);
    for (const secret of [
      'provider-secret',
      'provider-secret-backup',
      'route-secret-primary',
      'route-secret-escape',
      'secret-lane',
      'providerSlug',
      'providerModelId',
      'constraints',
      'routeId',
      'priority',
      'registry',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });
});
