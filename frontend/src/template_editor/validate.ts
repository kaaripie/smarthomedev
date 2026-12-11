// Полная проверка шаблона validateTemplate (proto.js стр. 315). Сообщения дословно, дедупликация.
// Ошибки сценариев — из области scenarios (scenarioErrors(t) → string[]).
import type { Catalog, CompiledSetting } from './catalog.ts';
import type { Template } from '../types/domain.ts';
import { model, isHead, positionTypeForModel } from './catalog.ts';
import { headSelectionAllowed, logicalPositions } from './compatibility.ts';
import { PIN_NOTE_MAX } from './layout.ts';
import { groupIssues } from './groups.ts';

// select всегда с options, number — с min/max (compileSetting); v — значение из шаблона как есть.
const badParam = (q: CompiledSetting, v: unknown) =>
  (q.type === 'select' && !q.options!.includes(v as string)) ||
  (q.type === 'number' &&
    (!Number.isFinite(+(v as number)) || +(v as number) < q.min! || +(v as number) > q.max!));

export function validateTemplate(
  cat: Catalog,
  t: Template,
  { scenarioErrors = () => [] }: { scenarioErrors?: (t: Template) => string[] } = {},
) {
  const errors: string[] = [];
  if (!t || typeof t !== 'object') return ['Нет структуры шаблона'];
  if (!t.name?.trim()) errors.push('Не задано название');
  if (!Array.isArray(t.rooms) || !t.rooms.some((r) => r.id === 'r0'))
    errors.push('Нет комнаты «Без комнаты»');
  if (!Array.isArray(t.positions) || !Array.isArray(t.scenarios))
    return [...errors, 'Нет списка устройств или сценариев'];
  for (const pin of t.pins || []) {
    if (pin.note === undefined) continue;
    if (typeof pin.note !== 'string' || pin.note.length > PIN_NOTE_MAX)
      errors.push(
        'Некорректный комментарий к ярлыку ' + pin.code + ' (до ' + PIN_NOTE_MAX + ' символов)',
      );
    else if (!t.positions.some((p) => p.code === pin.code))
      errors.push('Комментарий допустим только для ярлыка устройства: ' + pin.code);
  }
  const codes = new Set<string>();
  const rooms = new Set<string | undefined>((t.rooms || []).map((r) => r.id));
  if (rooms.size !== (t.rooms || []).length) errors.push('Повторяются ID комнат');
  for (const p of t.positions) {
    if (!/^[A-Za-z]+\d+$/.test(p.code) || codes.has(p.code))
      errors.push('Некорректный / повторный код позиции');
    codes.add(p.code);
    if (!cat.positionTypes[p.type] || positionTypeForModel(model(cat, p.model)) !== p.type)
      errors.push('Модель не соответствует типу позиции: ' + p.code);
    if (!rooms.has(p.room)) errors.push('Неизвестная комната: ' + p.code);
    if (isHead(cat, p) && p.parent) errors.push('У головного устройства не должно быть родителя');
    if (isHead(cat, p) && p.name !== model(cat, p.model)?.name)
      errors.push('Название головного устройства должно совпадать с моделью: ' + p.code);
    if (!isHead(cat, p) && !headSelectionAllowed(cat, t, p, p.parent))
      errors.push('Не найдено совместимое головное устройство: ' + p.code);
    for (const q of model(cat, p.model)?.params || [])
      if (badParam(q, p.params?.[q.key]))
        errors.push('Некорректный параметр ' + p.code + ': ' + q.name);
  }
  const names = new Set<string>();
  for (const ep of logicalPositions(cat, t).filter((x) => !isHead(cat, x))) {
    if (!ep.name?.trim()) errors.push('Не задано имя логического устройства ' + ep.key);
    const name = String(ep.name || '')
      .trim()
      .toLocaleLowerCase();
    if (names.has(name))
      errors.push('Названия логических устройств должны различаться: ' + ep.name);
    names.add(name);
    if (!rooms.has(ep.room)) errors.push('Неизвестная комната канала ' + ep.key);
    if (ep.settings)
      for (const q of model(cat, ep.physical.model)?.params || [])
        if (badParam(q, (ep.settings as Record<string, unknown>)[q.key]))
          errors.push('Некорректный параметр канала ' + ep.key + ': ' + q.name);
  }
  if (t.engineerChecks !== undefined) {
    if (!Array.isArray(t.engineerChecks)) errors.push('Проверки должны быть списком');
    else {
      const ids = new Set<unknown>();
      for (const x of t.engineerChecks) {
        if (
          !x ||
          typeof x.id !== 'string' ||
          !x.id ||
          ids.has(x.id) ||
          typeof x.title !== 'string' ||
          !x.title.trim() ||
          x.title.length > 160 ||
          typeof x.text !== 'string' ||
          !x.text.trim() ||
          x.text.length > 10000 ||
          !['online', 'offline', 'additional'].includes(x.mode)
        )
          errors.push('Проверьте заголовок, инструкцию и режим дополнительной проверки');
        ids.add(x?.id);
      }
    }
  }
  errors.push(...groupIssues(cat, t));
  errors.push(...scenarioErrors(t));
  return [...new Set(errors)];
}
