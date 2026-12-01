/**
 * 当前运行时**真接得住**的东西 —— 签入的那一份。
 *
 * 为什么是一个签入的常量,而不是从代码里扫出来:扫出来的清单会在重构时悄悄变
 * 大(有人 export 了一个新 renderer,名单就自己长了一条),于是「运行时能不能
 * 接住」这件事再也没有人拍板过。写成数据、跟着 PR 走,才是一次显式承诺。
 *
 * 编译器**不吃**这个常量:它吃调用方传进来的 target(测试注入自己的那一份)。
 * 这里只是 Task 5 那条 CLI 的默认值。
 */
import type { DefinitionRuntimeTarget } from './compiler';

/** 七种字段种类 = 契约里 `FieldDefinition` 的七支,一个不多一个不少。 */
const FIELD_KINDS = [
  'prompt',
  'choice',
  'boolean',
  'number',
  'media',
  'model-selector',
  'mode-tabs',
] as const;

/**
 * 标准渲染器键。客户端与服务端降级件目前是同一批 —— 服务端能渲染的东西不比
 * 客户端少,所以任何一个自定义 rendererKey 都能找到落脚点。等哪天客户端上了
 * 一个服务端渲染不出来的控件,这两张表就会分叉,那时编译器会自己报出来。
 */
const RENDERER_KEYS = [
  'prompt-textarea',
  'choice-segmented',
  'choice-select',
  'boolean-switch',
  'number-range',
  'media-upload',
  'model-selector',
  'mode-tabs',
] as const;

/** 九个取参 op = 契约里 `ParamExpression` 的九支。 */
const PARAMETER_OPS = [
  'literal',
  'field',
  'model-value',
  'first',
  'coalesce',
  'min',
  'allowed-or-first',
  'allowed-or-omit',
  'if',
] as const;

export const DEFINITION_RUNTIME_TARGET: DefinitionRuntimeTarget = {
  runtimeVersion: '1.0.0',
  fieldKinds: [...FIELD_KINDS],
  clientRendererKeys: [...RENDERER_KEYS],
  serverFallbackRendererKeys: [...RENDERER_KEYS],
  parameterOps: [...PARAMETER_OPS],
  pricingUnits: ['job', 'image', 'second'],
  /*
   * 带模型段的深链路由,**只有仓库里真存在那条动态路由的工具**能进 —— 写在
   * 前面只会让编译器放行一条死链,而死链的表现是用户点开就 404,不是编译期
   * 红一条。加一条之前先确认 `src/app/[locale]/(app)/suite/{tool}/[model]/`
   * 那个文件真在:
   *   - create-image → suite/create-image/[model]/page.tsx
   *   - create-video → suite/create-video/[model]/page.tsx(Task 10 补上)
   */
  deepLinkTools: ['create-image', 'create-video'],
  adapterDialectKeys: ['fal.video.generic', 'fal.image.gpt-image'],
};
