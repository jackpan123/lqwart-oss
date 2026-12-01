/**
 * sanitizeText / parseToolSlug / parseInputRefs 的机器判定(T1)。
 *
 * 这三个函数的共同处境:入参是 job.input —— 受理面把它声明成 z.unknown(),
 * 零校验、用户完全可控,而它们的输出直接进 media_asset_meta 的 text 列,
 * 且那条 INSERT 跑在 persist 事务里。所以这里的用例不是「正常输入对不对」,
 * 而是「敌意输入会不会把一条已付费产物的持久化整条回滚」。
 *
 * 三态断言(null / [] / 非空)在 parseInputRefs 上是**语义**断言不是形状断言:
 * null = 无从得知,[] = 已知无参考图,合并了就等于对用户撒谎。
 */
import { describe, expect, it } from 'vitest';

import {
  parseInputRefs,
  parseToolSlug,
  sanitizeText,
} from '@/shared/lib/asset-meta';

/** 真 NUL(0x00)。源码里不写字面量控制字符,免得被编辑器/格式化工具悄悄吃掉。 */
const NUL = String.fromCharCode(0);

/** 模拟 accept.ts 的落库路径:JSON.stringify 存 → JSON.parse 还原成真 NUL。 */
function roundTripInput(input: unknown): string {
  return JSON.stringify(input);
}

describe('sanitizeText', () => {
  it('去掉 NUL 并保留其余字符(PG 的 text 列拒收 0x00,报 22021 后整事务作废)', () => {
    expect(sanitizeText(`a${NUL}b${NUL}`)).toBe('ab');
  });

  it('NUL 能经 JSON 往返活着到这里 —— 这正是它必须被处理的原因', () => {
    const stored = roundTripInput({ prompt: `hi${NUL}there` });
    expect(stored).toContain('\\u0000');
    const revived = JSON.parse(stored) as { prompt: string };
    expect(revived.prompt).toContain(NUL);
    expect(sanitizeText(revived.prompt)).toBe('hithere');
  });

  it('只剩 NUL / 空白 → null(不是空串:读面对 null 与 "" 的表现不同)', () => {
    expect(sanitizeText(NUL)).toBeNull();
    expect(sanitizeText('   \n\t ')).toBeNull();
    expect(sanitizeText('')).toBeNull();
  });

  it('null / undefined / 非字符串一律 null', () => {
    expect(sanitizeText(null)).toBeNull();
    expect(sanitizeText(undefined)).toBeNull();
    expect(sanitizeText(42 as unknown as string)).toBeNull();
  });

  it('两端空白被 trim', () => {
    expect(sanitizeText('  a cat  ')).toBe('a cat');
  });

  it('按 max 截断,默认 8000', () => {
    expect(sanitizeText('abcdef', 3)).toBe('abc');
    expect(sanitizeText('x'.repeat(9000))).toHaveLength(8000);
    expect(sanitizeText('x'.repeat(8000))).toHaveLength(8000);
  });

  it('截断不留半个代理对(留了 pg 会把它编成 U+FFFD 静默存下)', () => {
    // '🙂' 是两个 UTF-16 码元,在 max=2 处正好被切成孤立高位代理。
    const out = sanitizeText('a🙂b', 2);
    expect(out).toBe('a');
    const lastCode = out === null ? 0 : out.charCodeAt(out.length - 1);
    expect(lastCode >= 0xd800 && lastCode <= 0xdbff).toBe(false);
  });

  it('截断落在空白上时尾部空白一并清掉;清空了就回 null', () => {
    expect(sanitizeText('a     b', 3)).toBe('a');
    expect(sanitizeText('ab   cd', 4)).toBe('ab');
    // 掐掉半个代理对后只剩空白 —— 这是唯一能走到「截断后为空」的路径。
    expect(sanitizeText('🙂 tail', 1)).toBeNull();
  });

  it('max 非法(0 / 负 / 小数)→ null,不静默按默认值放行', () => {
    expect(sanitizeText('abc', 0)).toBeNull();
    expect(sanitizeText('abc', -1)).toBeNull();
    expect(sanitizeText('abc', 1.5)).toBeNull();
  });
});

describe('parseToolSlug', () => {
  it('取 input.tool', () => {
    expect(parseToolSlug(roundTripInput({ tool: 'edit-image' }))).toBe(
      'edit-image'
    );
  });

  it('缺席回 null,**不拿 capability 兜底**(image.t2i 会造出第三套命名空间)', () => {
    expect(
      parseToolSlug(roundTripInput({ capability: 'image.t2i', prompt: 'a' }))
    ).toBeNull();
  });

  it('非字符串 / 空白 tool → null', () => {
    expect(parseToolSlug(roundTripInput({ tool: 123 }))).toBeNull();
    expect(parseToolSlug(roundTripInput({ tool: '   ' }))).toBeNull();
    expect(parseToolSlug(roundTripInput({ tool: null }))).toBeNull();
  });

  it('顺手净化:去 NUL、trim、封顶 128', () => {
    expect(parseToolSlug(roundTripInput({ tool: ` edit${NUL}-image ` }))).toBe(
      'edit-image'
    );
    expect(
      parseToolSlug(roundTripInput({ tool: 'z'.repeat(300) }))
    ).toHaveLength(128);
  });

  it('解不出的 JSON / 非对象 JSON → null 且不抛', () => {
    expect(parseToolSlug('not json at all')).toBeNull();
    expect(parseToolSlug('null')).toBeNull();
    expect(parseToolSlug('"edit-image"')).toBeNull();
    expect(parseToolSlug('[{"tool":"edit-image"}]')).toBeNull();
    expect(parseToolSlug('')).toBeNull();
  });
});

describe('parseInputRefs', () => {
  it('解不出的 input → null(无从得知)', () => {
    expect(parseInputRefs('{oops')).toBeNull();
    expect(parseInputRefs('')).toBeNull();
    expect(parseInputRefs('null')).toBeNull();
  });

  it('图生图工具 + 空 visualReferences → **null 而不是 []**', () => {
    // workbench.tsx 的 uploads 从没进过 job.input,所以这里的「空」只代表
    // 「input 里没写」,不代表用户没传图。说成 [] 就是把不知道讲成没有。
    expect(
      parseInputRefs(
        roundTripInput({ tool: 'image-upscale', visualReferences: [] })
      )
    ).toBeNull();
  });

  it('图生图工具连 visualReferences 键都没有 → null', () => {
    expect(
      parseInputRefs(roundTripInput({ tool: 'edit-image', prompt: 'x' }))
    ).toBeNull();
  });

  it('纯 t2i 工具 + 空 visualReferences → [](已知无参考图)', () => {
    expect(
      parseInputRefs(
        roundTripInput({ tool: 'create-image', visualReferences: [] })
      )
    ).toEqual([]);
    expect(
      parseInputRefs(roundTripInput({ tool: 'text-to-image', prompt: 'a cat' }))
    ).toEqual([]);
  });

  it('纯 t2i 工具带了参考图也照收(设计稿的 t2i 面支持风格参考)', () => {
    expect(
      parseInputRefs(
        roundTripInput({
          tool: 'create-image',
          visualReferences: ['https://media.example.com/ref/a.png'],
        })
      )
    ).toEqual(['https://media.example.com/ref/a.png']);
  });

  it('imageUrls 保序去重', () => {
    expect(
      parseInputRefs(
        roundTripInput({
          tool: 'edit-image',
          imageUrls: [
            'https://m.example/2.png',
            'https://m.example/1.png',
            'https://m.example/2.png',
          ],
        })
      )
    ).toEqual(['https://m.example/2.png', 'https://m.example/1.png']);
  });

  it('imageUrls 打头、visualReferences 追加,跨字段同样去重', () => {
    expect(
      parseInputRefs(
        roundTripInput({
          tool: 'edit-image',
          imageUrls: ['https://m.example/main.png'],
          visualReferences: [
            'https://m.example/style.png',
            'https://m.example/main.png',
          ],
        })
      )
    ).toEqual(['https://m.example/main.png', 'https://m.example/style.png']);
  });

  it('snake / camel / 单数三种方言都认(与 engine.ts 的 parseImageInput 同构)', () => {
    const expected = ['https://m.example/a.png'];
    expect(
      parseInputRefs(
        roundTripInput({ tool: 'edit-image', image_urls: expected })
      )
    ).toEqual(expected);
    expect(
      parseInputRefs(
        roundTripInput({ tool: 'edit-image', image_url: expected[0] })
      )
    ).toEqual(expected);
    expect(
      parseInputRefs(
        roundTripInput({ tool: 'edit-image', imageUrl: expected[0] })
      )
    ).toEqual(expected);
  });

  it('imageUrls 是空数组等同于键缺席:图生图仍是 null,t2i 仍是 []', () => {
    expect(
      parseInputRefs(roundTripInput({ tool: 'edit-image', imageUrls: [] }))
    ).toBeNull();
    expect(
      parseInputRefs(roundTripInput({ tool: 'create-image', imageUrls: [] }))
    ).toEqual([]);
  });

  it('非 http(s) 的 URL 一律丢弃(data:/blob: 点不开,还能把 text 列撑成几 MB)', () => {
    expect(
      parseInputRefs(
        roundTripInput({
          tool: 'edit-image',
          imageUrls: [
            'data:image/png;base64,AAAA',
            'blob:https://example.com/abc',
            '/relative/path.png',
            'https://m.example/ok.png',
          ],
        })
      )
    ).toEqual(['https://m.example/ok.png']);
  });

  it('全是垃圾 URL 时退回三态判定,不伪造 []', () => {
    expect(
      parseInputRefs(
        roundTripInput({
          tool: 'edit-image',
          imageUrls: ['data:image/png;base64,AAAA', 42, null],
        })
      )
    ).toBeNull();
  });

  it('条数与单条长度都有封顶,避免一次提交把 input_refs 撑爆', () => {
    const many = Array.from(
      { length: 100 },
      (_v, i) => `https://m.example/${i}.png`
    );
    expect(
      parseInputRefs(roundTripInput({ tool: 'edit-image', imageUrls: many }))
    ).toHaveLength(32);

    const tooLong = `https://m.example/${'x'.repeat(3000)}.png`;
    expect(
      parseInputRefs(
        roundTripInput({
          tool: 'edit-image',
          imageUrls: [tooLong, 'https://m.example/ok.png'],
        })
      )
    ).toEqual(['https://m.example/ok.png']);
  });

  it('未知工具 + 无主图 → null(白名单之外一律不敢下结论)', () => {
    expect(
      parseInputRefs(roundTripInput({ tool: 'something-new', prompt: 'a' }))
    ).toBeNull();
    expect(parseInputRefs(roundTripInput({ prompt: 'a' }))).toBeNull();
  });
});

describe('asset-meta 模块契约', () => {
  it('三个函数对任何字符串入参都不抛(它们跑在 persist 事务里)', () => {
    const hostile = [
      '',
      '{',
      'null',
      '[]',
      '"str"',
      '123',
      roundTripInput({ tool: { nested: true }, imageUrls: 'not-an-array' }),
      roundTripInput({ imageUrls: [[], {}, true] }),
      roundTripInput({ tool: `${NUL}${NUL}` }),
    ];
    for (const input of hostile) {
      expect(() => parseToolSlug(input)).not.toThrow();
      expect(() => parseInputRefs(input)).not.toThrow();
    }
    expect(() => sanitizeText(NUL.repeat(100), 10)).not.toThrow();
  });
});
