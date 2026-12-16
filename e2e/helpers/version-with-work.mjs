// Номер версии сам по себе не требует работы. Для проверки назначения наладчику
// увеличиваем фактический состав тестовой квартиры на один экземпляр.
export function versionWithWork(source, id) {
  const sensor = source.positions.find((position) => position.code === 'Ws1');
  if (!sensor) throw new Error('В тестовой конфигурации ожидается датчик Ws1');
  return {
    ...source,
    id,
    version: 3,
    positions: [...source.positions, { ...sensor, code: 'Ws9', positionId: id + ':Ws9' }],
  };
}
