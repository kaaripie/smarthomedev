import { activeChange } from './template-versions.mjs';

export function decisionTarget(row, templates) {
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
        item.version === row.templateState.pendingVersion,
    ) || null
  );
}
