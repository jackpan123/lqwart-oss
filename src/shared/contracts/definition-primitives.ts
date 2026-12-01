/**
 * 定义层的公共闸门 —— id 正则、整数闸、JSON 标量。
 *
 * 单独一个文件的理由不是「放不下」,是**依赖方向**:`tool-definition` 要在
 * `DefinitionBundle` 里装 `PricingRule[]`,必须取 `pricing-rule` 的值;若
 * `pricing-rule` 反过来也取 `tool-definition` 的值,就是一个 ESM 求值环 ——
 * 先被求值的那个模块会在 TDZ 上炸,而且只在打包后的生产里炸。把两边都要用的
 * 那几件东西沉到这个**谁都不 import 的叶子**里,环就不存在了,也不必靠「各写
 * 一份」来打断它(复制的正则迟早会各自漂)。
 *
 * 本文件只 import zod。任何时候都不要让它 import 同目录的另外两个契约文件。
 *
 * 公开名字仍从 `tool-definition` 出去(`DefinitionScalar` /
 * `DefinitionScalarSchema` 在那里再导出一次),消费方不需要知道这一层。
 */
import { z } from 'zod';

/**
 * 稳定标识符:字母开头,只含字母/数字/`-`/`_`。
 *
 * fieldId 是 camelCase 的(aspectRatio、imageCount),paramKey 是 snake_case
 * 的(num_images),两者都落在这个包络里。带空格或以数字开头的 id 会让
 * visibleWhen / fieldIds / pricingDimensions 这些**靠 id 连线**的地方在下游
 * 变成难查的断点,所以在契约层就闸死。
 */
export const IDENTIFIER_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;

/**
 * 引用 id:比标识符宽一档,额外放行 `.`。canonical 模型 id 带点是既成事实
 * (`kling-2.5`、`gemini-3.1-flash-image`、`seedream-5.0-lite`),用严格标识符
 * 会把线上已有的模型全判死。只放行有实例佐证的字符 —— 斜杠没有,就不开。
 */
export const REFERENCE_ID_PATTERN = /^[A-Za-z][A-Za-z0-9._-]*$/;

export const identifier = () =>
  z
    .string()
    .regex(
      IDENTIFIER_PATTERN,
      'must start with a letter and contain only letters, digits, "-" or "_"'
    );

export const referenceId = () =>
  z
    .string()
    .regex(REFERENCE_ID_PATTERN, 'must be a reference id without whitespace');

/** 非负整数:张数、字节、条数、积分这类「不可能是负的、不可能是半个」的量。 */
export const nonNegativeInt = () => z.number().int().nonnegative();

export type DefinitionScalar = string | number | boolean | null;

/** `z.number()`(zod 4)本身就拒 NaN 与 ±Infinity,所以这里不必再加 refine。 */
export const DefinitionScalarSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
]);
