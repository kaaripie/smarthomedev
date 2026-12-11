import type { CabinetState, Row } from './types/domain.ts';
import { clientServiceAssemblyContext } from './api/service-assembly.ts';
import { changeContextBlocksAssembly } from './change_work/assembly-gate.ts';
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

// Сервисная замена (UC-18 × UC-07/08): отгруженная квартира в работе по сервисной заявке
// открывает мастер только назначенному наладчику с серверной capability строки
// (registry.serviceContexts, clientServiceAssemblyContext): без неё — ни навигации, ни запроса.
// Команды мастера всё равно проверяет сервер (serviceAssemblyContext). Hn-замена ведёт на
// «Головные» (phase heads). Вход — этап
// «Устройства», если замена ещё не начата (phase '' после startServiceWork).
const serviceStages = ['heads', 'devices', 'tests', 'packing'];
function serviceAssemblyStage(
  row: Row,
  registry: CabinetState | null | undefined,
  actorId: string | null,
) {
  if (!row || row.workCase?.kind !== 'service') return null;
  if (!clientServiceAssemblyContext(registry, row, actorId as string)) return null;
  return serviceStages.includes(row.phase as string) ? row.phase : 'devices';
}

export function assemblyStage(
  row: Row,
  registry: CabinetState | null = null,
  actorId: string | null = null,
) {
  const service = serviceAssemblyStage(row, registry, actorId);
  if (service) return service;
  if (
    !row ||
    row.sealed ||
    row.shipped ||
    row.resident ||
    // UC-12: применённая работа по изменению ведёт квартиру по обычным этапам мастера
    // (proto finishDisassembly → view 0, applySelectiveUpdate → view 1|2).
    changeContextBlocksAssembly(row)
  ) {
    return null;
  }
  if (row.started !== true) return 'preparation';
  const key = row.phase || (row.assemblyStart ? 'heads' : null);
  if (key === 'preparation') return null;
  return assemblyStages.some((stage) => stage.key === key) ? key : null;
}
