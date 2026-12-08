export const assemblyStages = [
  {
    key: 'preparation',
    title: 'Подготовка',
    description: 'Состав физических приборов и подтверждение готовности рабочего места.',
  },
  {
    key: 'heads',
    title: 'Головные устройства',
    description: 'Подтверждённая привязка Hn, сверка экземпляра и обязательные проверки.',
  },
  {
    key: 'devices',
    title: 'Устройства',
    description: 'Назначение физических экземпляров, настройки, проверки и маркировка.',
  },
  {
    key: 'tests',
    title: 'Проверка комплекта',
    description: 'Сценарии, совместные проверки и восстановление рабочего состояния.',
  },
  {
    key: 'packing',
    title: 'Упаковка',
    description: 'Фото, документы, маркировка слотов и подтверждение наклеивания пломбы.',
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
