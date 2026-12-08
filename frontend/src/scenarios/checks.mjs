// Проверки инженера шаблона и подсказка об автоматических проверках.
// Перенос из прототипа v8.12: engineerChecks, materializeEngineerChecks, saveEngineerCheck,
// removeEngineerCheck, automaticChecksHint. Чистые функции; шаблон не мутируется.

import { AUTO_CHECKS_HINT, CHECKS_TEXT, MODE } from './texts.mjs';

const copy = (x) => JSON.parse(JSON.stringify(x));
export const ENGINEER_CHECK_MODES = ['online', 'offline', 'additional'];

/**
 * Проверки инженера. Если engineerChecks ещё не заведён, собираются из старых полей
 * offlineChecks (→ offline) и extra (→ online) с ключами final_local_i / final_project_i.
 */
export function engineerChecks(t) {
  if (Array.isArray(t.engineerChecks)) return t.engineerChecks;
  const legacy = (list) => (list || []).filter((x) => typeof x === 'string' && x.trim());
  return [
    ...legacy(t.offlineChecks).map((text, i) => ({
      id: 'legacy-local-' + i,
      key: 'final_local_' + i,
      title: CHECKS_TEXT.legacyLocal(i + 1),
      text,
      mode: 'offline',
    })),
    ...legacy(t.extra).map((text, i) => ({
      id: 'legacy-project-' + i,
      key: 'final_project_' + i,
      title: CHECKS_TEXT.legacyProject(i + 1),
      text,
      mode: 'online',
    })),
  ];
}

/** Ошибка формы проверки (после trim) или ''. */
export function validateEngineerCheck({ title, text, mode }) {
  if (!String(title ?? '').trim() || !String(text ?? '').trim()) return CHECKS_TEXT.errorRequired;
  if (!ENGINEER_CHECK_MODES.includes(mode)) return CHECKS_TEXT.errorMode;
  return '';
}

/** Значения формы диалога: существующая проверка или новая «Без интернета». */
export function engineerCheckForm(t, index = -1) {
  const item = engineerChecks(t)[index] || { title: '', text: '', mode: 'offline' };
  return {
    title: index < 0 ? CHECKS_TEXT.dialogAdd : CHECKS_TEXT.dialogEdit,
    values: { title: item.title, text: item.text, mode: item.mode },
  };
}

// Первое сохранение переводит старые поля в engineerChecks и очищает offlineChecks/extra.
const materialize = (t) => ({
  engineerChecks: copy(engineerChecks(t)),
  offlineChecks: [],
  extra: [],
});

/**
 * «Сохранить проверку». Ошибка → { error }. Успех → { patch } для черновика шаблона:
 * { engineerChecks, offlineChecks: [], extra: [] }. id/key существующей проверки сохраняются.
 */
export function saveEngineerCheck(t, index, input, nextId) {
  const title = String(input.title ?? '').trim();
  const text = String(input.text ?? '').trim();
  const mode = input.mode;
  const error = validateEngineerCheck({ title, text, mode });
  if (error) return { error };
  const patch = materialize(t);
  const prev = patch.engineerChecks[index];
  const item = { ...(prev || { id: nextId('ec') }), title, text, mode };
  if (prev) patch.engineerChecks[index] = item;
  else patch.engineerChecks.push(item);
  return { patch };
}

/** «Удалить» проверку (в прототипе — без подтверждения). Возвращает { patch }. */
export function removeEngineerCheck(t, index) {
  const patch = materialize(t);
  patch.engineerChecks.splice(index, 1);
  return { patch };
}

/**
 * Данные блока «Что уже включается в проверку комплекта автоматически».
 * @param {ReturnType<import('./model.mjs').createScenarioModel>} m
 */
export function automaticChecksHint(m, t) {
  const scenarios = (t.scenarios || []).map((x) => m.normalizeScenarioData(x, t));
  return {
    ...AUTO_CHECKS_HINT,
    scenarios: scenarios.map((x) => ({
      id: x.id,
      name: x.name,
      mode: x.mode,
      offline: x.mode === MODE.LOCAL,
      line: AUTO_CHECKS_HINT.scenarioLine(x.name, x.mode),
    })),
  };
}
