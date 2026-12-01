/**
 * Catch explicit appearance specifications that compete with approved reference
 * images. This is a preflight, not a claim that rendered identity has passed QA.
 * Actions involving clothing (wiping an apron, taking off a coat) remain valid.
 */
export function conflictingCharacterAppearance(text: string): string | null {
  const rules = [
    /(?:固定造型|角色外观|人物外观|发型设定|服装设定)\s*[:：][^。\n]+/u,
    /(?:黑|棕|金|白|红|银)(?:色)?(?:短发|长发|卷发|直发)/u,
    /(?:短发|长发|头发|黑发)(?:披散|扎起|盘起)/u,
    /(?:深蓝|浅蓝|深色|浅色|黑色|白色|棕色|红色|绿色|蓝色|条纹|格子)(?:的)?(?:针织|工装|皮革|皮|羊毛)?(?:外套|毛衣|围裙|夹克|衬衫|连衣裙|工装)/u,
    /\b(?:short|long|curly|straight)\s+(?:(?:black|brown|blond|red)\s+)?hair\b/i,
    /\b(?:black|white|brown|blue|navy|red|green|striped)\s+(?:\w+\s+)?(?:sweater|apron|jacket|shirt|dress|coat)\b/i,
  ];
  // Statements delegating appearance to the reference are not specifications.
  const candidate = text
    .split(/(?<=[。.!\n])/u)
    .filter(
      (line) =>
        !/^(?:人物|角色)?(?:的)?(?:脸|发型|服装|造型|外观).*?(?:完全|严格)?(?:以|遵循|跟随|同|与).*?参考图.*(?:一致|为准)/u.test(
          line.trim()
        )
    )
    .join('\n');
  for (const rule of rules) {
    const match = rule.exec(candidate);
    if (match) return match[0];
  }
  return null;
}
