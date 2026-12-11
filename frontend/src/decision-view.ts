import type { Row, Template } from './types/domain.ts';
import { activeChange } from './template-versions.ts';

export function decisionTarget(row: Row, templates: Template[]) {
  if (row?.templateState?.key !== 'decision' || row.resident) return null;
  const reference = activeChange(row)
    ? row.changeWork.nextTarget?.template || row.changeWork.target
    : row.snapshot;
  return (
    templates.find(
      (item) =>
        item.published === true &&
        item.obj === row.obj &&
        item.family === reference?.family &&
        // templateState.key === 'decision' проверен в начале функции.
        item.version === row.templateState!.pendingVersion,
    ) || null
  );
}
