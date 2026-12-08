export const assemblyStages = [
  {
    key: 'preparation',
    title: 'Подготовка',
    description: 'Устройства взяты со склада и распакованы, рабочее место готово.',
  },
  {
    key: 'heads',
    title: 'Головные устройства',
    description: 'Головные устройства привязаны, сверены по модели и S/N, промаркированы.',
  },
  {
    key: 'devices',
    title: 'Устройства',
    description: 'Устройства привязаны, проверены командой или событием и промаркированы.',
  },
  {
    key: 'tests',
    title: 'Проверка комплекта',
    description:
      'Количество сверено. Каждый сценарий проверен на стенде, локальный перечень — без роутера.',
  },
  {
    key: 'packing',
    title: 'Упаковка',
    description: 'Комплект перенесён в коробку, вложения на месте, пломба наклеена.',
  },
];

export function assemblyStage(row) {
  if (
    !row ||
    row.sealed ||
    row.shipped ||
    row.resident ||
    row.service ||
    row.rework ||
    row.workCase ||
    row.changeWork
  ) {
    return null;
  }
  if (row.started !== true) return 'preparation';
  const key = row.phase || (row.assemblyStart ? 'heads' : null);
  if (key === 'preparation') return null;
  return assemblyStages.some((stage) => stage.key === key) ? key : null;
}
