import type { ChangeWork, DiffEntry, Position } from '../types/domain.ts';
// План возврата физических экземпляров: сначала несопоставимые позиции, затем их поддеревья.
export function detachPlan(
  before: Position[] | null | undefined,
  after: Position[] | null | undefined,
  bindings: Record<string, unknown> | null | undefined,
): string[] {
  const installed = (before ?? []).filter(({ code }) => Boolean(bindings?.[code]));
  const signature = ({ parent, model, type }: Position) =>
    JSON.stringify([parent ?? null, model, type]);
  const compatible = new Map((after ?? []).map((p) => [p.code, signature(p)]));
  const children = new Map<string | null | undefined, string[]>();
  const queue: string[] = [];
  for (const p of installed) {
    if (compatible.get(p.code) !== signature(p)) queue.push(p.code);
    if (!children.has(p.parent)) children.set(p.parent, []);
    children.get(p.parent)!.push(p.code);
  }
  const required = new Set(queue);
  for (const owner of required) {
    for (const child of children.get(owner) ?? []) required.add(child);
  }
  return [...required];
}

// Прямые изменения выполняются всегда. Из прежнего плана нужны только незакрытые
// различия, если их ещё нет в прямом сравнении; результат изменённого задания не переносится.
export function remainingDiff(work: ChangeWork, direct: DiffEntry[], total: DiffEntry[]) {
  const key = (entry: DiffEntry) => JSON.stringify([entry.type, entry.label]);
  const finished = new Set((work.tasks ?? []).filter((_, i) => work.checks?.[i]));
  const accepted = new Set(
    (work.diff ?? [])
      .filter((e) => finished.has(e.label))
      .map((e) => JSON.stringify([key(e), e.after])),
  );
  const seen = new Set(direct.map(key));
  const result = direct.slice();
  for (const e of total) {
    const id = key(e);
    if (seen.has(id) || accepted.has(JSON.stringify([id, e.after]))) continue;
    result.push(e);
    seen.add(id);
  }
  return result;
}

// Реквизиты связи принадлежат предыдущей работе, новые задания и отметки — только следующей.
export function successor(
  old: ChangeWork,
  plan: Partial<ChangeWork> & Pick<ChangeWork, 'id' | 'status' | 'source' | 'target'>,
): ChangeWork {
  const inherited: Partial<ChangeWork> = {};
  for (const field of [
    'autoReturn',
    'serviceId',
    'createdService',
    'wasShipped',
    'wasSealed',
  ] as const)
    (inherited as Record<string, unknown>)[field] = old[field];
  return { ...inherited, kind: 'update', returned: {}, checks: {}, ...plan };
}
