import type { ContinuityFact } from '@/shared/contracts/director-continuity';
import type { DirectorScenePlanInput } from '@/shared/contracts/director-scene-plan';

export function segmentContinuityContext(
  plan: DirectorScenePlanInput,
  shotId: string
) {
  const shots = [...plan.shots].sort((a, b) => a.startMs - b.startMs);
  const index = shots.findIndex((shot) => shot.shotId === shotId);
  const current = shots[index];
  const previous = shots[index - 1];
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!current)
    return {
      header: '',
      errors: ['Segment is missing from the scene plan.'],
      warnings,
      opening: [],
      closing: [],
    };
  const locked = plan.continuity?.lockedFacts ?? [];
  const state = current.segment?.continuity;
  // Carry every unchanged property forward; an omitted property cannot erase it.
  const carry = new Map<string, string>();
  for (const shot of shots.slice(0, index)) {
    if (shot.segment?.continuity?.breakReason) carry.clear();
    for (const fact of shot.segment?.continuity?.opening ?? [])
      carry.set(fact.key, fact.value);
    for (const fact of shot.segment?.continuity?.closing ?? [])
      carry.set(fact.key, fact.value);
  }
  const openingMap = new Map(state?.breakReason ? [] : carry);
  for (const fact of state?.opening ?? []) {
    if (
      !state?.breakReason &&
      carry.has(fact.key) &&
      carry.get(fact.key) !== fact.value
    )
      errors.push(
        `Opening state for “${fact.key}” differs from the previous ending. Describe the transition or preserve its value.`
      );
    openingMap.set(fact.key, fact.value);
  }
  const closingMap = new Map(openingMap);
  for (const fact of state?.closing ?? []) closingMap.set(fact.key, fact.value);
  for (const fact of locked) {
    for (const values of [openingMap, closingMap])
      if (values.has(fact.key) && values.get(fact.key) !== fact.value)
        errors.push(
          `“${fact.key}” conflicts with the locked scene value “${fact.value}”.`
        );
  }
  const opening = [...openingMap].map(([key, value]) => ({ key, value }));
  const closing = [...closingMap].map(([key, value]) => ({ key, value }));
  const print = (facts: ContinuityFact[]) =>
    facts.map((fact) => `${fact.key}：${fact.value}`).join('；');
  const lines = ['【连续性设定】以下为创作约束，不代表画面已经验收通过。'];
  if (locked.length) lines.push(`全场固定：${print(locked)}`);
  else
    warnings.push(
      'No fixed scene facts have been recorded. Check layout, clocks and recurring props.'
    );
  if (state?.breakReason) lines.push(`明确转场：${state.breakReason}`);
  else if (previous) lines.push(`承接上一段结束动作：${previous.exitAction}`);
  lines.push(`本段开始：${print(opening) || current.entryAction}`);
  lines.push(`本段结束：${print(closing) || current.exitAction}`);
  if (!state?.closing.length)
    warnings.push(
      'No structured ending state is recorded; only the planned action is inherited.'
    );
  const views =
    current.segment?.referenceImages?.filter(
      (image) => image.role === 'scene_view'
    ) ?? [];
  if (
    views.some(
      (image) => !plan.continuity?.reviewedViewUrls.includes(image.url)
    )
  )
    warnings.push('Unreviewed multi-view images are excluded from generation.');
  return {
    header: lines.join('\n'),
    errors: [...new Set(errors)],
    warnings,
    opening,
    closing,
  };
}

/** Idempotent replacement keeps client and server from doubling their generated headers. */
export function withContinuityHeader(prompt: string, header: string) {
  const clean = prompt
    .replace(/\[LQW_CONTINUITY\][\s\S]*?\[\/LQW_CONTINUITY\]\s*/g, '')
    .trim();
  return `[LQW_CONTINUITY]\n${header}\n[/LQW_CONTINUITY]\n${clean}`;
}
