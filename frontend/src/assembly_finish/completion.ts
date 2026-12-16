// Чистый предикат завершения работ мастера (serviceCompletionBlocker эталона, часть про шаги).
// Только чтение серверной строки R4; браузерные флаги не учитываются.
//
// Источник истины по шагам (stepsDone из finishGate):
//   prep    — row.assemblyStart
//   heads   — row.headStageHistory: переход to:'devices'
//   devices — row.deviceStageHistory: переход to:'tests' (assembly_flow / UC-08)
//   tests   — итоговые проверки готовы (row.finalChecks) + row.finishHistory to:'packing'
//   packing — row.packing.done — отметка {by, at} completePacking (не true). Без пломбы (сервис
//             начат) — только историческое свидетельство исходной пломбы (packingEvidence):
//             отметка, finishHistory packing→sealed, finishJournal step-packing, readySnapshot
//             той же пломбы и согласованная с ними сохранённая подпись.
// Непройденные проверки — row.finalChecks.results.failures; лишние устройства — flow.extras.

import type { CabinetState, Row } from '../types/domain.ts';
import type { FinishFlow } from './projection.ts';
import type { PackingState, Stamp } from './packing.ts';
import { defaultFlowAdapter, finishGate, currentPacking } from './projection.ts';

export const COMPLETION_BLOCKERS = Object.freeze({
  STEPS_NOT_CONFIRMED: 'Сначала повторно подтвердите затронутые шаги наладки',
  CHECKS_FAILED: 'Есть непройденные проверки',
  EXTRA_DEVICES: 'Уберите лишние устройства',
});

const isStamp = (done: unknown): done is Stamp =>
  Boolean(done) &&
  typeof done === 'object' &&
  typeof (done as Stamp).by === 'string' &&
  (done as Stamp).by.length > 0 &&
  typeof (done as Stamp).at === 'string' &&
  !Number.isNaN(Date.parse((done as Stamp).at));

const scalar = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

/**
 * Свидетельство шага «Упаковка» без пломбы — историческое, исходной пломбы. Одна транзакция
 * methods.ts (reconcile): completePacking → packing.done = {by, at}; finishHistory
 * {from:'packing', to:'sealed', actorId, at}; finishJournal {key:'step-packing', by, at};
 * row.readySnapshot (captureReadyRecord, schema 1, at той же пломбы). Сохранённая подпись
 * упаковки — JSON-кортеж packingSignature на момент пломбы; она сверяется только с этими
 * историческими записями, а не с текущим составом (эталон: packingSync/flowInvalidate в
 * serviceWork сохраняют шаг «Упаковка»). Замена приборов и изменение проверок снимают шаги
 * «Устройства»/«Проверка комплекта» (stepsDone/positionsComplete), а не упаковку.
 * Это проверка согласованности записей ЛК, не подлинности: согласованную подмену всех историй
 * она не исключает. Наружу — только нейтральный STEPS_NOT_CONFIRMED, без полей кортежа.
 */
function packingEvidence(row: Row, packing: PackingState | null) {
  const done = packing?.done;
  if (!isStamp(done)) return false;
  const last = [...(Array.isArray(row.finishHistory) ? row.finishHistory : [])]
    .reverse()
    .find((x) => x?.to === 'sealed');
  if (!last || last.from !== 'packing' || last.actorId !== done.by || last.at !== done.at)
    return false;
  const journaled = (Array.isArray(row.finishJournal) ? row.finishJournal : []).some(
    (x) => x?.key === 'step-packing' && x.by === done.by && x.at === done.at,
  );
  if (!journaled) return false;
  const ready = row.readySnapshot;
  if (
    !ready ||
    ready.schema !== 1 ||
    ready.at !== done.at ||
    ready.rowId !== row.id ||
    ready.objectId !== row.obj
  )
    return false;
  // isStamp(packing?.done) выше подтверждает packing.
  const artifacts: Partial<PackingState['artifacts']> = packing!.artifacts || {};
  let tuple: unknown;
  try {
    tuple = JSON.parse(artifacts.signature as string);
  } catch {
    return false;
  }
  if (!Array.isArray(tuple) || tuple.length !== 10) return false;
  const [config, , , workerId, number, floor, section] = tuple as [
    { obj?: unknown; version?: unknown; id?: unknown } | null,
    ...unknown[],
  ];
  if (!config || typeof config !== 'object' || config.obj !== ready.objectId) return false;
  // Без row.snapshot шаблон брался из каталога, а снимок — из пустого snapshot: template '' и
  // version строки — недостаточно данных для сверки версии, а не противоречие.
  if (ready.template && scalar(config.version) !== ready.version) return false;
  if (
    scalar(number) !== ready.number ||
    scalar(floor) !== ready.floor ||
    scalar(section) !== ready.section
  )
    return false;
  if (workerId !== done.by) return false;
  const layout = artifacts.document?.layoutKey;
  if (typeof layout === 'string' && layout.split('|')[0] !== (config.id || '')) return false;
  const { seal, sealPdf } = artifacts;
  if (seal && sealPdf && (seal.by !== sealPdf.by || seal.at !== sealPdf.at)) return false;
  return true;
}

/**
 * '' | 'STEPS_NOT_CONFIRMED' | 'CHECKS_FAILED' | 'EXTRA_DEVICES'.
 * Порядок как в эталоне: шаги → проверки → лишние. Fail closed: нет шаблона/строки — шаги не подтверждены.
 * flow — адаптер позиций (в демо finishFlowAdapterFrom(finishFlowAdapter) из api/device-pairing.ts).
 */
export function assemblyCompletionBlocker(
  row: Row,
  state: CabinetState,
  options: FinishFlow | { flow?: FinishFlow; request?: unknown } = {},
) {
  // Третий аргумент: адаптер позиций или { flow, request }. request (заявка сервиса) не нужен:
  // в эталоне startServiceWork ничего не сбрасывает, шаги снимаются только командами изменений
  // (flowInvalidate), а в R4 эти команды удаляют записи, по которым считаются предикаты.
  const flow =
    typeof (options as FinishFlow | undefined)?.positionDone === 'function'
      ? (options as FinishFlow)
      : (options as { flow?: FinishFlow } | undefined)?.flow || defaultFlowAdapter;
  if (!row || !state) return 'STEPS_NOT_CONFIRMED';
  const g = finishGate(state, row, (row.workCase?.workerId || row.worker) as string, flow);
  if (!g.kit) return 'STEPS_NOT_CONFIRMED';
  const s = g.gate.stepsDone;
  const packing = row.packing ? currentPacking(row, g.gate) : null;
  const steps =
    s.prep &&
    s.heads &&
    s.devices &&
    testsWitnessed(row, g) &&
    g.gate.positionsComplete &&
    (Boolean(row.sealed) || packingEvidence(row, packing) || serviceSealEvidence(row, options));
  if (!steps) return 'STEPS_NOT_CONFIRMED';
  // Проверки до finalReady: markFinalFailure (clearFrom) снимает подтверждения от строки провала.
  if (g.gate.failuresCount > 0) return 'CHECKS_FAILED';
  if (!g.gate.finalReady) return 'STEPS_NOT_CONFIRMED';
  if (g.gate.extras > 0) return 'EXTRA_DEVICES';
  return '';
}

/**
 * Р-131: в сервисе отгруженный комплект не переупаковывается – пломбу подтверждает снимок
 * готовности (readySnapshot) этой квартиры, записанный при опломбировании. Только для
 * начатого сервиса этой строки (request – запись сервиса, workCase – её зеркало).
 */
function serviceSealEvidence(row: Row, options: unknown) {
  const request = (options as { request?: { id?: unknown } } | undefined)?.request;
  const ready = row.readySnapshot;
  return Boolean(
    request &&
      typeof request.id === 'string' &&
      row.shipped &&
      !row.resident &&
      row.workCase?.kind === 'service' &&
      row.workCase.serviceId === request.id &&
      ready &&
      ready.schema === 1 &&
      ready.rowId === row.id &&
      ready.objectId === row.obj,
  );
}

/**
 * Шаг «Проверка комплекта» засвидетельствован и не инвалидирован (без finalReady, чтобы отличить
 * непройденную проверку): переход tests→packing в finishHistory, фаза не откатана reconcile,
 * результаты того же контекста (invalidateFinish их удаляет, смена состава меняет token).
 */
function testsWitnessed(row: Row, g: ReturnType<typeof finishGate>) {
  return (
    Boolean(
      [...(Array.isArray(row.finishHistory) ? row.finishHistory : [])]
        .reverse()
        .find((x) => x?.to === 'packing')?.at,
    ) &&
    ['packing', '', null, undefined].includes(row.phase) &&
    Boolean(row.finalChecks) &&
    row.finalChecks!.contextToken === g.kit!.contextToken
  );
}
