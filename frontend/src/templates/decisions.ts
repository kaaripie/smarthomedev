/**
 * «Решения по квартирам · vN» в списке шаблонов (proto.js v8.12: versionDecisions, keepVersionReason).
 * Только чтение: сами решения выполняет существующая команда decideTemplateVersion (UC-04).
 */
import type { Person, Row } from '../types/domain.ts';
import type { TemplatesState } from './read-model.ts';
import { kitBadgeRow } from '../api/kit-badge-row.ts';
import { activeChange, serviceDecisionWait, approvalWaitText } from '../template-versions.ts';
import {
  isDecisionVersion,
  resolveTemplatesWriteScope,
  TemplatesError,
  versionDecisionRequired,
} from './read-model.ts';

export const DECISION_TEXTS = Object.freeze({
  title: (version: number) => `Решения по квартирам · v${version}`,
  intro:
    'Только квартиры, по которым требуется решение. Неначатые обновляются автоматически; принятые решения здесь не показываются.',
  columns: Object.freeze(['Квартира', 'Текущая версия', 'Состояние', 'Решение']),
  emptyTitle: 'Решений не требуется',
  emptyText: 'Нет квартир, ожидающих решения по этой версии.',
  apply: 'Обновить',
  keep: 'Оставить как было',
  keepTitle: (number: string | number) => `Оставить как было · квартира ${number}`,
  keepText: (current: number, target: number) => `Оставить v${current} вместо v${target}.`,
  keepReason: 'Обоснование (обязательно)',
  reasonRequired: 'Укажите обоснование',
});

const byNumber = (a: Row, b: Row) =>
  String(a.number ?? '').localeCompare(String(b.number ?? ''), 'ru', { numeric: true });

/** Доступно только инженеру (allow('engineer')) у последней опубликованной версии > 1. */
export function templateVersionDecisions(
  view: TemplatesState,
  person: Person | null,
  input: { objectId?: string; templateId?: string },
) {
  resolveTemplatesWriteScope(view, person, input?.objectId as string);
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
      // activeChange(row) — у строки есть changeWork.
      keepVersion: activeChange(row) ? row.changeWork!.target.version : row.version,
      // Бейдж статуса комплекта как в реестре (KitStatusBadges), а не своя подпись.
      kit: kitBadgeRow(row, view.templates),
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
