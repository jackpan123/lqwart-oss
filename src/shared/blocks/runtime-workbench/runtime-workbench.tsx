'use client';

/**
 * 定义驱动工作台的**影子外壳** —— 名单内的人能看见的那一面。
 *
 * 它把一份 `RuntimeCatalogSnapshot` 摆成面板:布局按定义里的 `layout.sections`,
 * 控件按白名单渲染器,价格用 `evaluatePricing` 当场试算。全部状态在本地
 * (`useDefinitionForm`),**一条网络路径都没有**。
 *
 * 四条这一期必须守住的事:
 *
 * ① `mode:'shadow'` 下 **Generate 是死的**。不是「点了给个提示」,是根本没有那条
 *   路径:没有 form、没有 action、没有 fetch。影子面的意义是「先让真实定义在真
 *   浏览器里跑一遍」,一旦它能提交,一次误点就是真扣积分的一单。
 *
 * ② **模型清单点开才装**(`next/dynamic` + `ssr:false`)——省的是**代码**,不是
 *   数据:`snapshot.models`(含每条的诊断信息)本来就在 RSC 载荷里,首屏一定
 *   已经发过去了。这条只让清单那段渲染代码晚点下载,不构成任何遮蔽。
 *
 * ③ 换模型**只改地址栏**(`history.replaceState`),不发导航:面板状态全在本地,
 *   一次真导航会把用户刚填的东西冲掉,而深链又必须跟着变(刷新要回到同一个模型)。
 *
 * ④ 根节点上挂 `data-definition-version` / `data-catalog-version` /
 *   `data-release-sha`:线上排障的第一个问题永远是「这个人看到的是哪一版
 *   定义、哪一版名录、哪一版代码」,没有这三个属性就只能靠猜。
 *
 * 浮层**,把它当左栏的一组摆出来 —— 少一个浮层不影响这一期要验证的东西(定义
 * 能不能驱动出正确的控件与价格),而漏掉那几个控件会让影子价永远只有一种组合。
 * 同理:布局里没提到的字段落到末尾一组,而不是**静默消失**(这个仓库栽过三次
 * 「白名单漏一条,功能安静少一块」)。
 */
import dynamic from 'next/dynamic';
import { useState } from 'react';

import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';
import type { RuntimeCatalogSnapshot } from '@/shared/contracts/runtime-catalog';
import type { FieldDefinition } from '@/shared/contracts/tool-definition';
import { cn } from '@/shared/lib/utils';

import { DefinitionField, isFieldRendererSupported } from './definition-field';
import { RouteNotice, type RouteNoticeKind } from './route-notice';
import {
  selectActiveValues,
  selectPriceQuote,
  selectVisibleFields,
  useDefinitionForm,
} from './use-definition-form';

/** 点开才装(省的是代码,不是数据 —— 见头注 ②)。 */
const RuntimeModelSelector = dynamic(
  () =>
    import('./model-selector').then((module) => module.RuntimeModelSelector),
  { ssr: false }
);

export interface RuntimeWorkbenchProps {
  snapshot: RuntimeCatalogSnapshot;
  /** 由路由解析定下来(Task 8 的 resolver),外壳**不猜、不回落**。 */
  activeModelId: string;
  /** 语言前缀在内的深链前缀,如 `/en/suite/create-video`。 */
  routeBasePath: string;
  notice?: RouteNoticeKind;
  /**
   * 这一面跑的是哪一版代码(构建期注入 → RSC 入口 → 这里 → 根节点的
   * `data-release-sha`)。**由服务端传下来**而不是在这里读 `process.env`:
   * 这个组件是 'use client' 的,浏览器里的 `process.env` 只有构建期被内联过
   * 的东西,读它等于把「有没有内联成功」变成一个运行期谜题。
   */
  releaseSha?: string;
  /** 一期只有影子档。写成字面量类型:哪天要开公开档,必须显式放宽这里。 */
  mode: 'shadow';
}

interface RenderedSection {
  id: string;
  slot: string;
  fields: FieldDefinition[];
}

/**
 * 按定义里的分组摆字段;布局没提到的可见字段收到末尾一组。
 * 「静默消失」在这个仓库里是惯犯 —— 宁可摆得难看,也不能少一块。
 */
function groupSections(
  sections: ReadonlyArray<{ id: string; slot: string; fieldIds: string[] }>,
  visibleFields: FieldDefinition[]
): RenderedSection[] {
  const byId = new Map(visibleFields.map((field) => [field.id, field]));
  const placed = new Set<string>();
  const rendered: RenderedSection[] = [];

  for (const section of sections) {
    const fields: FieldDefinition[] = [];
    for (const fieldId of section.fieldIds) {
      const field = byId.get(fieldId);
      if (!field || placed.has(fieldId)) continue;
      placed.add(fieldId);
      fields.push(field);
    }
    if (fields.length > 0)
      rendered.push({ id: section.id, slot: section.slot, fields });
  }

  const orphans = visibleFields.filter((field) => !placed.has(field.id));
  if (orphans.length > 0)
    rendered.push({ id: 'unsectioned', slot: 'left-rail', fields: orphans });

  return rendered;
}

export function RuntimeWorkbench({
  snapshot,
  activeModelId,
  routeBasePath,
  notice,
  releaseSha,
  mode,
}: RuntimeWorkbenchProps) {
  const definition = snapshot.toolDefinition;
  const { state, dispatch } = useDefinitionForm(definition, activeModelId);
  const [selectorOpen, setSelectorOpen] = useState(false);

  const values = selectActiveValues(state, definition);
  const visibleFields = selectVisibleFields(state, definition);
  // 每次渲染都重算:试算是纯函数、输入就在手上,缓存它只会多一处会漂的真相。
  const price = selectPriceQuote(state, definition);

  const activeModel = snapshot.models.find(
    (model) => model.modelId === state.activeModelId
  );
  const rendererBlocked = visibleFields.some(
    (field) => !isFieldRendererSupported(field)
  );

  const handleSelect = (modelId: string) => {
    setSelectorOpen(false);

    /*
     * 地址栏只在**面板真的换了模型**时才动。三道闸与 reducer 的
     * `switchModel` 前置条件逐条同源(同一个模型 / 编译产物里没有这条绑定 ⇒
     * reducer 原样返回):判据分两处写的话,迟早出现「地址变了、面板没变」——
     * 那时刷新一次就把用户带到另一个模型上,而他从没选过它。
     */
    if (modelId === state.activeModelId) return;
    const compiled = definition.models.find(
      (model) => model.definition.canonicalModelId === modelId
    );
    if (!compiled) return;

    // 深链段只从快照里取:把用户可控的段拼进地址就是一个开放重定向入口。
    const next = snapshot.models.find((model) => model.modelId === modelId);
    if (!next) return;

    dispatch({ type: 'switchModel', modelId });
    if (typeof window === 'undefined') return;
    window.history.replaceState(
      window.history.state,
      '',
      `${routeBasePath}/${next.routeSlug}${window.location.search}${window.location.hash}`
    );
  };

  const sections = groupSections(
    definition.tool.layout.sections,
    visibleFields
  );

  const left = (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <header className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-white/85">
          {definition.tool.title}
        </span>
        <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] uppercase tracking-wide text-white/40">
          {mode}
        </span>
      </header>

      <RouteNotice notice={notice} />

      <button
        type="button"
        data-model-selector-toggle={state.activeModelId}
        aria-expanded={selectorOpen}
        onClick={() => setSelectorOpen((open) => !open)}
        className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white/85 hover:bg-white/[0.07]"
      >
        <span>{activeModel?.displayName ?? state.activeModelId}</span>
        <span aria-hidden className="text-white/40">
          ⌄
        </span>
      </button>

      {selectorOpen && (
        <RuntimeModelSelector
          models={snapshot.models}
          activeModelId={state.activeModelId}
          onSelect={handleSelect}
        />
      )}

      {sections.map((section) => (
        <section
          key={section.id}
          data-section={section.id}
          data-section-slot={section.slot}
          className={cn(
            'flex flex-col gap-3 rounded-xl border border-white/[0.06] p-3',
            section.slot === 'left-rail-half' && 'sm:w-1/2'
          )}
        >
          {section.fields.map((field) => (
            <DefinitionField
              key={field.id}
              field={field}
              value={values[field.id]}
              values={values}
              onChange={(fieldId, value) =>
                dispatch({ type: 'setField', fieldId, value })
              }
            />
          ))}
        </section>
      ))}

      {state.notices.map((formNotice) => (
        <p
          key={formNotice.id}
          role="status"
          data-form-notice={formNotice.kind}
          className="flex items-start justify-between gap-2 rounded-lg bg-white/[0.05] px-3 py-2 text-[11px] text-white/60"
        >
          <span>{formNotice.message}</span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() =>
              dispatch({ type: 'dismissNotice', id: formNotice.id })
            }
            className="shrink-0 text-white/40 hover:text-white/70"
          >
            ×
          </button>
        </p>
      ))}

      <div className="mt-auto flex flex-col gap-2 border-t border-white/[0.06] pt-3">
        <p
          data-shadow-price={price.ok ? 'quoted' : 'unpriced'}
          data-list-credits={price.ok ? String(price.quote.listCredits) : ''}
          className="flex items-baseline justify-between gap-2 text-xs text-white/60"
        >
          <span>
            {price.ok
              ? `${price.quote.listCredits} credits`
              : `Unpriced: ${price.error.code}`}
          </span>
          <span className="text-[10px] text-white/35">
            {price.ok ? price.quote.pricingVersion : 'shadow pricing'}
          </span>
        </p>

        {/*
         * 影子档的 Generate:`disabled` + 没有任何 handler。没有 form、没有
         * action,连一条能被误接上的路径都不留(见头注 ①)。
         */}
        <button
          type="button"
          data-generate-button={mode}
          data-blocked={rendererBlocked ? 'renderer' : 'shadow'}
          disabled
          className="rounded-full bg-white/[0.10] px-4 py-2 text-sm text-white/40"
        >
          Shadow preview
        </button>
      </div>
    </div>
  );

  const right = (
    <div className="flex min-h-0 flex-1 flex-col gap-2 pl-2">
      <div
        data-results-placeholder="shadow"
        className="flex flex-1 items-center justify-center rounded-[20px] border border-white/[0.04] bg-[#121314] text-xs text-white/30"
      >
        Shadow preview — nothing is generated from this panel.
      </div>

      <aside
        data-diagnostics="runtime-catalog"
        className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-[20px] border border-white/[0.04] bg-[#121314] px-4 py-3 text-[11px] text-white/40"
      >
        <Diagnostic label="definition" value={snapshot.definitionVersion} />
        <Diagnostic label="catalog" value={snapshot.catalogVersion} />
        <Diagnostic label="capability" value={snapshot.capability} />
        <Diagnostic label="generated" value={snapshot.generatedAt} />
        <Diagnostic
          label="compatibility"
          value={activeModel?.compatibility ?? 'unknown'}
        />
        <Diagnostic
          label="list credits"
          value={
            price.ok
              ? `${price.quote.listCredits} (${price.quote.pricingVersion})`
              : price.error.code
          }
        />
      </aside>
    </div>
  );

  return (
    <div
      data-runtime-workbench-v2={mode}
      data-definition-version={snapshot.definitionVersion}
      data-catalog-version={snapshot.catalogVersion}
      data-release-sha={releaseSha}
      data-active-model={state.activeModelId}
      className="h-full min-h-0"
    >
      <SuiteShell left={left} right={right} />
    </div>
  );
}

function Diagnostic({ label, value }: { label: string; value: string }) {
  return (
    <>
      <span className="text-white/30">{label}</span>
      <span data-diagnostic={label} className="truncate text-white/60">
        {value}
      </span>
    </>
  );
}

export default RuntimeWorkbench;
