import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = path.join(process.cwd(), 'src');

/**
 * Radix 的 Item 型组件不接受空串 value —— 空串被保留给「清除选择、回落
 * placeholder」的语义,传空串会在**渲染期**抛
 * `A <Select.Item /> must have a value prop that is not an empty string`。
 *
 * 这类错误的代价与它的低级程度不成比例:它不是 SSR 错误(Worker 照样返
 * 200),而是客户端水合时炸掉整棵 React 树 —— 用户看到的是一整页
 * “This page couldn't load”,而 typecheck、构建、部署、CI 全绿。
 * `/admin/providers/overrides` 上线当天就是这么全白的(ADR 0006 的核心
 * 功能页,一个 `<SelectItem value="">` 的「默认路由」选项)。
 *
 * 想要「无选择/默认」语义就用哨兵值(如 `__default__`),提交时映射回
 * undefined —— 见 override-form.tsx 的 FOLLOW_MODEL_ROUTING。
 */
const ITEM_COMPONENTS = [
  'SelectItem',
  'RadioGroupItem',
  'ToggleGroupItem',
  'DropdownMenuRadioItem',
  'ContextMenuRadioItem',
  'MenubarRadioItem',
  'TabsTrigger',
];

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walk(full);
      } else if (entry.name.endsWith('.tsx')) out.push(full);
    }
  };
  walk(dir);
  return out;
}

describe('Radix Item 的 value 不得为空串', () => {
  it('src 下无 <XxxItem value=""> —— 它会在渲染期炸掉整页', () => {
    const pattern = new RegExp(
      `<(${ITEM_COMPONENTS.join('|')})\\b[^>]*\\svalue=(""|{''}|{""}|{\`\`})`,
      'g'
    );
    const offenders: string[] = [];

    // 注释行要跳过 —— 讲清楚「为什么不能这么写」的地方难免原样写出反例
    // (override-form.tsx 的 FOLLOW_MODEL_ROUTING 头注就是),那不是违规代码。
    const isComment = (line: string) => /^\s*(\/\/|\/\*|\*)/.test(line);

    for (const file of tsxFiles(SRC_ROOT)) {
      const source = fs.readFileSync(file, 'utf8');
      const lines = source.split('\n');
      lines.forEach((line, i) => {
        if (isComment(line)) return;
        pattern.lastIndex = 0;
        if (pattern.test(line)) {
          offenders.push(`${path.relative(process.cwd(), file)}:${i + 1}`);
        }
      });
    }

    expect(offenders).toEqual([]);
  });
});
