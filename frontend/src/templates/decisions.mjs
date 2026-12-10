/**
 * «Решения по квартирам · vN» в списке шаблонов (proto.js v8.12: versionDecisions, keepVersionReason).
 * Только чтение: сами решения выполняет существующая команда decideTemplateVersion (UC-04).
 */
import { activeChange, serviceDecisionWait, approvalWaitText } from '../template-versions.mjs';
import {
  isDecisionVersion,
  resolveTemplatesWriteScope,
  TemplatesError,
  versionDecisionRequired,
} from './read-model.mjs';

export const DECISION_TEXTS = Object.freeze({
  title: (version) => `Решения по квартирам · v${version}`,
  intro:
    'Только квартиры, по которым требуется решение. Неначатые обновляются автоматически; принятые решения здесь не показываются.',
  columns: Object.freeze(['Квартира', 'Текущая версия', 'Состояние', 'Решение']),
  emptyTitle: 'Решений не требуется',
  emptyText: 'Нет квартир, ожидающих решения по этой версии.',
  apply: 'Применить новую',
  keep: 'Оставить старую',
  keepTitle: (number) => `Оставить старую версию · квартира ${number}`,
  keepText: (current, target) => `Оставить v${current} вместо v${target}.`,
  keepReason: 'Обоснование (обязательно)',
  reasonRequired: 'Укажите обоснование',
});

const stateLabel = (row) =>
  row.shipped ? 'Отгружена' : row.sealed ? 'Готова' : row.paused ? 'Приостановлена' : 'В работе';
const byNumber = (a, b) =>
  String(a.number ?? '').localeCompare(String(b.number ?? ''), 'ru', { numeric: true });

/** Доступно только инженеру (allow('engineer')) у последней опубликованной версии > 1. */
export function templateVersionDecisions(view, person, input) {
  resolveTemplatesWriteScope(view, person, input?.objectId);
  const t = view.templates.find(
    (item) => item.id === input.templateId && item.obj === input.objectId && item.published,
  );
  if (!t || !isDecisionVersion(view, t))
    throw new TemplatesError(
      'NOT_FOUND',
      'DECISIONS_NOT_AVAILABLE',
      'Решение больше не требуется или недоступно',
    );
  const rows = view.apartments
    .filter((row) => versionDecisionRequired(view, row, t))
    .sort(byNumber)
    .map((row) => ({
      id: row.id,
      number: String(row.number ?? ''),
      version: row.version,
      keepVersion: activeChange(row) ? row.changeWork.target.version : row.version,
      state: stateLabel(row),
      ...(serviceDecisionWait(row) ? { decisionBlocker: approvalWaitText } : {}),
    }));
  return {
    title: DECISION_TEXTS.title(t.version),
    templateId: t.id,
    version: t.version,
    intro: DECISION_TEXTS.intro,
    rows,
  };
}
