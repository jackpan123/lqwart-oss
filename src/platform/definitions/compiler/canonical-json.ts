/**
 * 规范化 JSON 与 SHA-256 —— 编译产物「同一份输入 = 同一串字节」的地基。
 *
 * 为什么不能直接用 `JSON.stringify`:它保留**对象键的插入顺序**。同一份定义,
 * 在 A 机器上是先写 `label` 后写 `id`,在 B 机器上反过来,`JSON.stringify` 就给
 * 出两串不同的字节、两个不同的哈希 —— 而两边的定义**完全一样**。版本比对里
 * 这表现为「什么都没改却显示改了」,查起来毫无线索。所以这里递归按码元序排键。
 *
 * 反过来,**数组顺序原样保留**:字段顺序就是渲染顺序,把它排序掉等于让「换个
 * 顺序」这件事在哈希里消失。
 *
 * 还有一条:JSON 装不下的值一律**抛**,而不是像 `JSON.stringify` 那样悄悄丢
 * (`undefined` 变没、函数变没、`NaN` 变 `null`)。悄悄丢会让一个写坏的定义
 * 编出一份看着正常、少了半个字段的产物 —— 那比编不出来危险得多。
 *
 * 本文件用 `node:crypto`。它只被 `src/platform/definitions/**` import,永远不
 * 进客户端包(客户端拿到的是编译**产物**,不是编译器)。
 */
import { createHash } from 'node:crypto';

/** 编译器自身的版本。产物里带着它 —— 换了编译器,产物哈希就该变。 */
export const DEFINITION_COMPILER_VERSION = '1.0.0';

/**
 * 按 Unicode 码点排序。
 *
 * `Array.prototype.sort()` 的默认比较是按 **UTF-16 码元**,代理对(星形面字符)
 * 上与码点序不一致。id 正则里当然不会有 emoji,但这个函数也给 `optionSets` 的
 * key、`creditsByValue` 的档位值排序 —— 那些是用户可写的字符串。
 */
function compareCodePoints(left: string, right: string): number {
  const leftPoints = Array.from(left);
  const rightPoints = Array.from(right);
  const shared = Math.min(leftPoints.length, rightPoints.length);

  for (let index = 0; index < shared; index += 1) {
    const a = leftPoints[index].codePointAt(0) ?? 0;
    const b = rightPoints[index].codePointAt(0) ?? 0;
    if (a !== b) return a < b ? -1 : 1;
  }
  if (leftPoints.length === rightPoints.length) return 0;
  return leftPoints.length < rightPoints.length ? -1 : 1;
}

/** 普通对象(字面量或 `Object.create(null)`)才收;类实例一律拒。 */
function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as object | null;
  return prototype === null || prototype === Object.prototype;
}

function reject(value: unknown, path: string): never {
  const kind =
    typeof value === 'object' && value !== null
      ? (Object.getPrototypeOf(value) as { constructor?: { name?: string } })
          ?.constructor?.name ?? 'object'
      : typeof value;
  throw new TypeError(
    `canonicalStringify: ${kind} is not representable as JSON at "${path || '/'}"`
  );
}

function write(value: unknown, path: string, into: string[]): void {
  if (value === null) {
    into.push('null');
    return;
  }

  switch (typeof value) {
    case 'string':
      into.push(JSON.stringify(value));
      return;
    case 'number':
      // NaN / ±Infinity 会被 `JSON.stringify` 悄悄写成 `null` —— 一个价格
      // 变成 null 而没有任何报错,正是「账对不上」的来源。
      if (!Number.isFinite(value)) reject(value, path);
      // `-0` 与 `0` 在 JSON 里同形,这里也让它们同形(否则同一个数会有两个哈希)。
      into.push(JSON.stringify(value === 0 ? 0 : value));
      return;
    case 'boolean':
      into.push(value ? 'true' : 'false');
      return;
    case 'object':
      break;
    // undefined / function / symbol / bigint
    default:
      reject(value, path);
  }

  const objectValue = value as object;

  if (Array.isArray(objectValue)) {
    into.push('[');
    for (const [index, item] of objectValue.entries()) {
      if (index > 0) into.push(',');
      write(item, `${path}/${index}`, into);
    }
    into.push(']');
    return;
  }

  // Date/Map/Set/RegExp/类实例:`JSON.stringify` 会把它们变成 `{}` 或字符串,
  // 都是「看着成功了,数据没了」。
  if (!isPlainObject(objectValue)) reject(objectValue, path);

  const record = objectValue as Record<string, unknown>;
  const keys = Object.keys(record).sort(compareCodePoints);

  into.push('{');
  let written = 0;
  for (const key of keys) {
    if (written > 0) into.push(',');
    into.push(JSON.stringify(key), ':');
    write(record[key], `${path}/${key}`, into);
    written += 1;
  }
  into.push('}');
}

/** 递归排键、保数组顺序的 JSON 序列化。JSON 装不下的值一律抛。 */
export function canonicalStringify(value: unknown): string {
  const chunks: string[] = [];
  write(value, '', chunks);
  return chunks.join('');
}

/** 规范化后的 UTF-8 字节的 SHA-256(小写 hex)。 */
export function canonicalSha256(value: unknown): string {
  return createHash('sha256').update(canonicalStringify(value), 'utf8').digest('hex');
}

/**
 * 深拷贝一份**只含 JSON 值**的数据,顺手丢掉值为 `undefined` 的键。
 *
 * 为什么需要它:zod 的 `.optional()` 在输入里显式写了 `key: undefined` 时会把
 * 这个键**留在**输出上。那样的对象过不了 `canonicalStringify`(它拒 undefined),
 * 于是一份语义上完全正常的定义会让编译器抛异常而不是给出报告。归一阶段先把
 * 这类噪音清掉,`canonicalStringify` 就能保持严格。
 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item: unknown) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object' && isPlainObject(value)) {
    const record = value as Record<string, unknown>;
    const rebuilt: Record<string, unknown> = {};
    for (const key of Object.keys(record)) {
      const item = record[key];
      if (item === undefined) continue;
      rebuilt[key] = stripUndefined(item);
    }
    return rebuilt as unknown as T;
  }
  return value;
}
