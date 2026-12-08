// Полная проверка шаблона validateTemplate (proto.js стр. 315). Сообщения дословно, дедупликация.
// Ошибки сценариев — из области scenarios (scenarioErrors(t) → string[]).
import { model, isHead, positionTypeForModel } from './catalog.mjs';
import { headSelectionAllowed, logicalPositions } from './compatibility.mjs';
import { PIN_NOTE_MAX } from './layout.mjs';

const badParam = (q, v) =>
  (q.type === 'select' && !q.options.includes(v)) ||
  (q.type === 'number' && (!Number.isFinite(+v) || +v < q.min || +v > q.max));

export function validateTemplate(cat, t, { scenarioErrors = () => [] } = {}) {
  const errors = [];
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
  const codes = new Set();
  const rooms = new Set((t.rooms || []).map((r) => r.id));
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
  const names = new Set();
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
        if (badParam(q, ep.settings[q.key]))
          errors.push('Некорректный параметр канала ' + ep.key + ': ' + q.name);
  }
  if (t.engineerChecks !== undefined) {
    if (!Array.isArray(t.engineerChecks)) errors.push('Проверки должны быть списком');
    else {
      const ids = new Set();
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
  errors.push(...scenarioErrors(t));
  return [...new Set(errors)];
}
