import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * 守卫:模型面板的下拉菜单(All providers / All features)是 .oa-toolbar 里的
 * absolute 浮层。工具条一旦成了滚动/裁剪容器(overflow 非 visible),菜单就被
 * 静默裁掉 —— 看不见、点下去落到身后的模型行上(2026-08-23 生产验收实抓:
 * 窄栏容器查询里残留的 overflow-x:auto)。这类「overflow 裁浮层」已栽过四次,
 * 这里用一条纯文本检查钉死:凡是命中 .oa-toolbar 的规则都不许写 overflow。
 */
const css = readFileSync(
  resolve(__dirname, '../../src/shared/blocks/image-suite/model-selector.css'),
  'utf8'
);

function rulesFor(selectorNeedle: string): string[] {
  const found: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of css.matchAll(re)) {
    if (match[1].includes(selectorNeedle)) found.push(match[2]);
  }
  return found;
}

describe('model-selector.css popover safety', () => {
  it('never turns .oa-toolbar into a clipping/scrolling container (it hosts the filter menus)', () => {
    const bodies = rulesFor('.oa-toolbar');
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
      expect(body).not.toMatch(/overflow(-x|-y)?\s*:/);
    }
  });

  it('keeps the filter menu above the list rows', () => {
    const [toolbar] = rulesFor('.oa-toolbar {').length
      ? rulesFor('.oa-toolbar {')
      : rulesFor('.oa-toolbar');
    expect(toolbar).toMatch(/position:\s*relative/);
    expect(toolbar).toMatch(/z-index:\s*\d+/);
  });
});
