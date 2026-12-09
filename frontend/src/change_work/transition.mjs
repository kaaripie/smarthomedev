// План возврата физических экземпляров: сначала несопоставимые позиции, затем их поддеревья.
export function detachPlan(before, after, bindings) {
  const installed = (before ?? []).filter(({ code }) => Boolean(bindings?.[code]));
  const signature = ({ parent, model, type }) => JSON.stringify([parent ?? null, model, type]);
  const compatible = new Map((after ?? []).map((p) => [p.code, signature(p)]));
  const children = new Map();
  const queue = [];
  for (const p of installed) {
    if (compatible.get(p.code) !== signature(p)) queue.push(p.code);
    if (!children.has(p.parent)) children.set(p.parent, []);
    children.get(p.parent).push(p.code);
  }
  const required = new Set(queue);
  for (const owner of required) {
    for (const child of children.get(owner) ?? []) required.add(child);
  }
  return [...required];
}

// Прямые изменения выполняются всегда. Из прежнего плана нужны только незакрытые
// различия, если их ещё нет в прямом сравнении; результат изменённого задания не переносится.
export function remainingDiff(work, direct, total) {
  const key = (entry) => JSON.stringify([entry.type, entry.label]);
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
export function successor(old, plan) {
  const inherited = {};
  for (const field of ['autoReturn', 'serviceId', 'createdService', 'wasShipped', 'wasSealed'])
    inherited[field] = old[field];
  return { ...inherited, kind: 'update', returned: {}, checks: {}, ...plan };
}
