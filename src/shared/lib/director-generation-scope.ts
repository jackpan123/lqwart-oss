/** Resolve explicit user scope before any model-proposed quote is accepted. */
export type SegmentTarget = {
  shotId: string;
  number: number;
  duration: number;
  hasVideo: boolean;
  sceneNumber?: number;
};

function sceneNumbers(text: string): number[] {
  const numerals: Record<string, number> = {
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
  };
  const numbers = Array.from(
    text.matchAll(/第\s*(\d+|[一二两三四五六七八九十])\s*场|\bscene\s+(\d+)/gi),
    (match) => Number(match[1] ?? match[2]) || numerals[match[1]]
  );
  if (/\bfirst scene\b/i.test(text)) numbers.push(1);
  return [...new Set(numbers)].filter(Boolean);
}

function segmentNumbers(text: string): number[] {
  const numbers = new Set<number>();
  const ordinals: Record<string, number> = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
    first: 1,
    second: 2,
    third: 3,
    fourth: 4,
    fifth: 5,
    sixth: 6,
    seventh: 7,
    eighth: 8,
    ninth: 9,
    tenth: 10,
  };
  for (const match of text.matchAll(
    /第\s*(\d+|[一二三四五六七八九十])\s*(?:个)?\s*(?:分镜|片段|段|镜头|视频)|\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+(?:storyboard|segment|shot|video)\b/gi
  )) {
    const value = (match[1] ?? match[2]).toLowerCase();
    numbers.add(ordinals[value] ?? Number(value));
  }
  for (const match of text.matchAll(
    /(?:分镜|storyboards?|segments?)\s*(\d+(?:\s*(?:[、,，和及&]|and|[-–—至到])\s*\d+)*)/gi
  )) {
    for (const part of match[1].split(/\s*(?:[、,，和及&]|and)\s*/i)) {
      const range = /^(\d+)\s*[-–—至到]\s*(\d+)$/.exec(part);
      if (range) {
        const start = Number(range[1]),
          end = Number(range[2]);
        if (end >= start && end - start <= 200)
          for (let n = start; n <= end; n++) numbers.add(n);
      } else if (/^\d+$/.test(part)) numbers.add(Number(part));
    }
  }
  return [...numbers];
}

export function requestedSegmentScope(text: string) {
  const clauses = text.split(
    /[，,](?!\s*\d)|[;；。\n]|\bthen\b|再(?=生成|重拍)/i
  );
  const excluded = new Set<number>();
  const excludedScenes = new Set<number>();
  const redoScenes = new Set<number>();
  const redoNumbers = new Set<number>();
  const positive: string[] = [];
  let redoAll = false;
  let deniesGeneration = false;
  let hasNegative = false;
  for (const clause of clauses) {
    const numbers = segmentNumbers(clause);
    const scenes = sceneNumbers(clause);
    const negation =
      /(?:不要|不用|不必|不需要|不想|暂不|先不|不再|不|别|跳过|停止|取消|do not|don't|skip|stop|cancel)\s*(?:再)?(?:生成|重做|重拍|重新生成|generate|generating|redo|reshoot|regenerate|分镜|segment)(.*)/i.exec(
        clause
      );
    const negativeObject = negation?.[1] ?? '';
    const ancillaryOnly =
      /^\s*(?:字幕|水印|配音|背景音乐|音乐|音频|音效|声音|对白|subtitles?|watermarks?|music|voiceover|audio|sound|dialogue)/i.test(
        negativeObject
      ) &&
      !/(?:视频|画面|分镜|\bvideos?\b|\bsegments?\b|\bstoryboards?\b)/i.test(
        negativeObject
      );
    const negative = Boolean(negation && !ancillaryOnly);
    if (negative) {
      hasNegative = true;
      numbers.forEach((number) => excluded.add(number));
      scenes.forEach((number) => excludedScenes.add(number));
      // “只生成 1、2，其余暂不生成” restricts the positive list, not the entire batch.
      if (
        !numbers.length &&
        !scenes.length &&
        !/其他|其余|剩余|\b(?:other|rest|remaining)\b/i.test(clause)
      )
        deniesGeneration = true;
      continue;
    }
    positive.push(clause);
    if (/重做|重拍|重新生成|\b(?:redo|reshoot|regenerate)\b/i.test(clause)) {
      numbers.forEach((number) => redoNumbers.add(number));
      scenes.forEach((number) => redoScenes.add(number));
      if (/全部|所有|\ball\b/i.test(clause)) redoAll = true;
    }
  }
  const allowed = positive.join('；');
  if (
    hasNegative &&
    !/(?:生成|重拍|重做|generate|make|redo|reshoot|regenerate)/i.test(allowed)
  )
    deniesGeneration = true;
  // Parse the original positive list too: commas separating numbers are not clauses.
  const numbers = segmentNumbers(allowed);
  const scenes = sceneNumbers(allowed);
  const first =
    !numbers.length &&
    !scenes.length &&
    /先生成\s*[1一]\s*个|(?:generate|make)\s+(?:just\s+)?(?:one|1|the first)\b/i.test(
      allowed
    );
  const all =
    /生成全部|全部分镜|所有分镜|(?:其余|剩余|其他).{0,6}生成|(?:generate|make)\s+(?:all|remaining)|all\s+(?:storyboards|segments)/i.test(
      allowed
    );
  const mode: 'first' | 'all' | 'named' | 'scene' | 'unspecified' = first
    ? 'first'
    : numbers.length
      ? 'named'
      : scenes.length
        ? 'scene'
        : all
          ? 'all'
          : 'unspecified';
  return {
    mode,
    numbers,
    scenes,
    excludedScenes: [...excludedScenes],
    redoScenes: [...redoScenes],
    redoNumbers: [...redoNumbers],
    redoAll,
    excluded: [...excluded],
    deniesGeneration,
  };
}

export function selectSegmentTargets(
  targets: SegmentTarget[],
  proposedIds: string[],
  request: string
) {
  const scope = requestedSegmentScope(request);
  const requested = (target: SegmentTarget) =>
    !scope.excluded.includes(target.number) &&
    (!target.sceneNumber ||
      !scope.excludedScenes.includes(target.sceneNumber)) &&
    (!scope.scenes.length ||
      (target.sceneNumber !== undefined &&
        scope.scenes.includes(target.sceneNumber))) &&
    !scope.deniesGeneration &&
    (scope.mode === 'first' ||
      scope.mode === 'all' ||
      scope.mode === 'scene' ||
      (scope.mode === 'named'
        ? scope.numbers.includes(target.number)
        : proposedIds.includes(target.shotId)));
  const canRedo = (target: SegmentTarget) =>
    scope.redoAll ||
    scope.redoNumbers.includes(target.number) ||
    (target.sceneNumber !== undefined &&
      scope.redoScenes.includes(target.sceneNumber));
  const eligible = targets.filter(
    (target) => requested(target) && (!target.hasVideo || canRedo(target))
  );
  return {
    selected: scope.mode === 'first' ? eligible.slice(0, 1) : eligible,
    scope,
    skipped: targets.filter(
      (target) => requested(target) && target.hasVideo && !canRedo(target)
    ),
  };
}
