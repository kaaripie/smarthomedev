// Серверная проекция шагов «Проверка комплекта» и «Упаковка».
// Всё, что нужно правилам (kit и gate), вычисляется здесь из текущих row + snapshot + revision.
// Флаги готовности от браузера не принимаются. Опубликованный шаблон и row.snapshot только читаются.
//
// Данные квартиры этой области (отдельно от шаблона):
//   row.finalChecks = { contextToken, results }      — результаты итоговых проверок
//   row.packing     = { checks, photos, artifacts, done } — упаковка; фото — только метаданные и ref
//   row.finishHistory = [{ from, to, actorId, at, revision }]
//   row.finishJournal = [{ key, text, detail, by, at, revision }]

import type { CabinetState, Row } from '../types/domain.ts';
import type { FinalScenarioRef } from './final-checks.ts';
import type { PackingGate } from './packing.ts';
import { activeChange, configuration, pendingVersionDecision } from '../template-versions.ts';
import { activeApartment, serviceSessionReason, workSessionReason } from '../api/work-session.ts';
import { clientServiceAssemblyContext } from '../api/service-assembly.ts';
import { createDeviceCatalog } from '../scenarios/catalog.ts';
import { createScenarioModel, type ScenarioModel } from '../scenarios/model.ts';
import * as finalScenarios from '../scenarios/final.ts';
import { DEVICE_CATALOG } from '../template_editor/device-catalog.ts';
import {
  emptyFinalResults,
  finalChecksView,
  finalReady,
  reconcileFinalResults,
} from './final-checks.ts';
import {
  artifactReady,
  emptyPacking,
  layoutKey,
  packingBlockers,
  packingEnabled,
  packingSignature,
  photoWindow,
  syncPacking,
} from './packing.ts';
import { kitDocumentModel, objectOf, sealModel } from './kit-document.ts';

let model: ScenarioModel | null = null;
/** Модель сценариев по каталогу v8.12 (ленивая, общая на модуль). */
export function scenarioModel() {
  if (!model) model = createScenarioModel(createDeviceCatalog(DEVICE_CATALOG));
  return model;
}

/**
 * Адаптер готовности позиций из assembly_flow. Подставьте devicePositionDone и pairingExtras
 * из api/device-pairing.ts. Временная консервативная реализация: позиция готова только при
 * подтверждённой привязке и записанном переходе «Устройства» → «Проверка комплекта».
 */
/** Готовность позиций для finishGate. */
export interface FinishFlow {
  positionDone(state: CabinetState, row: Row, code: string): boolean;
  extras(state: CabinetState, row: Row): number;
}

export const defaultFlowAdapter: FinishFlow = Object.freeze({
  positionDone(state: CabinetState, row: Row, code: string) {
    const leftDevices = (row.deviceStageHistory || []).some((x) => x?.to === 'tests');
    const bound = Boolean(row.bound?.[code]);
    const head = row.headBindings?.[code];
    const device = row.deviceBindings?.[code];
    return (
      leftDevices &&
      bound &&
      ((head?.status === 'confirmed' && head.deviceId === row.bound![code]) ||
        device?.deviceId === row.bound![code])
    );
  },
  extras(state: CabinetState, row: Row) {
    return Array.isArray(row.pairingExtras) ? row.pairingExtras.length : 0;
  },
});

/**
 * Обёртка над finishFlowAdapter из api/device-pairing.ts (assembly_flow):
 * головные позиции готовы по подтверждённой привязке Hn и завершённому этапу Hn
 * (у assembly_flow предикат только для конечных устройств); extras — число лишних устройств.
 */
/** Адаптер готовности позиций (assembly_flow или defaultFlowAdapter). */
export interface FinishFlowSource {
  positionDone(state: CabinetState, row: Row, code: string): unknown;
  extras(state: CabinetState, row: Row): unknown;
}

export function finishFlowAdapterFrom(adapter: FinishFlowSource): FinishFlow {
  return Object.freeze({
    positionDone(state: CabinetState, row: Row, code: string) {
      const head = row?.headBindings?.[code];
      if (head) {
        // Последний переход, а не «когда-либо»: сервисный сброс Hn дописывает to:'heads'.
        const leftHeads = lastTo(row.headStageHistory) === 'devices';
        return (
          leftHeads &&
          head.status === 'confirmed' &&
          (!row.bound?.[code] || row.bound[code] === head.deviceId)
        );
      }
      return adapter.positionDone(state, row, code) === true;
    },
    extras(state: CabinetState, row: Row) {
      const out = adapter.extras(state, row);
      return Array.isArray(out) ? out.length : Number(out) || 0;
    },
  });
}

const identities = (row: Row) => {
  const out: Record<string, { deviceId: string | undefined; sn: string | null }> = {};
  for (const [code, b] of Object.entries(row.headBindings || {}))
    if (b?.status === 'confirmed') out[code] = { deviceId: b.deviceId, sn: b.sn || null };
  for (const [code, b] of Object.entries(row.deviceBindings || {}))
    out[code] = { deviceId: b.deviceId, sn: b.sn || null };
  return out;
};

/** Состав и сценарии комплекта в форме модели final-checks. null — нет опубликованного шаблона. */
export function finishKit(state: CabinetState, row: Row) {
  const t = configuration(row, state.templates);
  if (!t) return null;
  const m = scenarioModel();
  const bound = { ...(row.bound || {}) };
  const legacyIssues = row.finalChecks?.legacyIssues || {};
  const rows = finalScenarios.finalRows(m, t, { legacyIssues });
  const ids = identities(row);
  const logicalCount = (t.positions || []).reduce((n, p) => n + m.catalog.physicalChannels(p), 0);
  const contextToken = JSON.stringify([
    t.id,
    t.version,
    t.positions || [],
    t.scenarios || [],
    t.engineerChecks || null,
    legacyIssues,
    bound,
    ids,
  ]);
  return {
    templateId: t.id,
    version: t.version,
    positions: t.positions || [],
    groups: t.groups || [],
    bound,
    identities: ids,
    scenarios: t.scenarios || [],
    rows,
    logicalCount,
    contextToken,
    snapshot: t,
    isScenarioBound: (sc: FinalScenarioRef | undefined) =>
      finalScenarios.scenarioBound(m, t, bound, sc),
    runDetail: (sc: FinalScenarioRef) => finalScenarios.scenarioRunDetail(m, t, sc),
    // Согласовано со scenarios: доказательство привязано к row.identity, а не к индексу в ключе.
    proofMatchesRow:
      typeof finalScenarios.proofMatchesRow === 'function'
        ? finalScenarios.proofMatchesRow
        : undefined,
  };
}

/** Результаты проверок, актуальные для текущего контекста; устаревшие не используются. */
export type FinishKit = NonNullable<ReturnType<typeof finishKit>>;

export function currentResults(row: Row, kit: FinishKit | null) {
  const saved = row.finalChecks;
  if (!kit || !saved || saved.contextToken !== kit.contextToken) return emptyFinalResults();
  return reconcileFinalResults(kit, saved.results);
}

/** Тексты finalStageVersionBlock прототипа. */
export function finalStageBlock(state: CabinetState, row: Row) {
  if (activeChange(row)) {
    const work = row.changeWork;
    if (work.nextTarget) {
      return (
        'Сначала выполните согласованное продолжение до v' +
        work.nextTarget.template.version +
        '; промежуточные итоговые проверки и упаковка не нужны'
      );
    }
    if (work.status !== 'Применена')
      return 'Сначала начните и примените согласованную доработку или замену конфигурации';
  }
  return '';
}

/**
 * serviceWork прототипа: начатая сервисная заявка (в IC6 — workCase kind 'service' «В работе»).
 * Доработка/замена у неотгруженной квартиры (UC-12, workCase assembly|rework) сервисом не
 * считается: фото, сверка актуальности и сброс упаковки работают как в обычной сборке.
 */
export function serviceWork(row: Row) {
  const work = row?.workCase;
  return Boolean(work?.status === 'В работе' && !['assembly', 'rework'].includes(work.kind));
}

/** versionSealBlock прототипа. */
export const PACKING_VERSION_WAIT = 'Упаковка недоступна: ожидается решение инженера по версии';
export function versionSealBlock(state: CabinetState, row: Row) {
  const pending = pendingVersionDecision(row, state.templates);
  if (pending) return PACKING_VERSION_WAIT;
  if (activeChange(row)) {
    const w = row.changeWork;
    if (w.nextTarget) return 'Есть согласованное продолжение до v' + w.nextTarget.template.version;
    if (w.status !== 'Применена' || !w.technicalComplete)
      return 'Сначала выполните техническую часть доработок';
    if (w.wasSealed && !w.newBox) return 'Требуется новая коробка';
  }
  return '';
}

/** returnBoxBlock прототипа. */
export function returnBoxBlock(row: Row) {
  const w = row.changeWork;
  if (!row.shipped && activeChange(row) && w!.kind === 'update' && !w!.technicalComplete)
    return 'Сначала завершите работы по обновлению шаблона';
  const r = row.returnToWork;
  if (
    r?.kind === 'manual' &&
    r.status === 'Активен' &&
    r.newBox &&
    !(r.workList?.trim() && r.workTypes?.length)
  )
    return 'Заполните список выполненных работ и вид работ';
  return r?.status === 'Активен' && !r.newBox
    ? 'Подтвердите новую коробку: прежняя коробка и пломба не используются'
    : '';
}

/** Блокеры шага «Проверка комплекта» (flowBlockersV64 i===3 + flowBlockers), порядок эталона. */
export function testsBlockers(gate: PackingGate) {
  if (gate.validTemplate === false) return ['Назначьте опубликованный шаблон'];
  const reasons = [];
  // Не подтверждённые предыдущие шаги называются явно: строки проверок без причины не выключаются.
  if (gate.stepsDone && !gate.stepsDone.prep)
    reasons.push('Сначала подтвердите шаг «Подготовка»: начало сборки не записано');
  if (gate.stepsDone && !gate.stepsDone.heads)
    reasons.push('Сначала подтвердите шаг «Головные устройства»');
  if (!gate.stepsDone?.devices) reasons.push('Сначала подтвердите шаг «Устройства»');
  if (!gate.positionsComplete)
    reasons.push('Завершите назначение, маркировку и проверку каждой позиции');
  if (gate.extras) reasons.push('Остались лишние устройства');
  if (!gate.finalReady)
    reasons.push('Завершите итоговый пересчёт и все применимые сценарные и локальные проверки');
  if (gate.failuresCount)
    reasons.push('Разберите неуспешные проверки и подтвердите повторный результат');
  if (gate.finalStageBlock) reasons.push(gate.finalStageBlock);
  return reasons;
}

/** Блок «Возврат в работу» и предупреждение о новой коробке на этапе упаковки (flowPackingPanel). */
export function returnBoxView(row: Row) {
  const r = row?.returnToWork;
  return {
    active: r?.status === 'Активен',
    newBox: Boolean(r?.newBox),
    changeWarning: Boolean(row && activeChange(row) && row.changeWork?.wasSealed),
  };
}

function changeReasons(row: Row) {
  if (!activeChange(row)) return [];
  const w = row.changeWork;
  const out = [];
  if (w.status !== 'Применена' || !w.technicalComplete)
    out.push('Завершите техническую часть доработок');
  if (w.wasSealed && !row.shipped && !w.newBox)
    out.push('Для вскрытого комплекта нужна новая коробка');
  return out;
}

type Transition = { to?: string; at?: string } | null | undefined;
const lastTo = (list: Transition[] | undefined) =>
  Array.isArray(list) && list.length ? list.at(-1)?.to : null;

const lastAt = (list: Transition[] | undefined, to: string) =>
  [...(Array.isArray(list) ? list : [])].reverse().find((x) => x?.to === to)?.at || null;

/**
 * Условия этапов. Активность считается так же, как у других этапов в repo:
 * назначенный наладчик, сборка начата и не на паузе, нет другой активной квартиры.
 */
// { client: true } — только assemblyFinishView (реестр клиента): сервисный контекст берётся из
// проекции serviceContexts (clientServiceAssemblyContext). Сервер (methods.ts, completion.ts)
// вызывает без опции: workSessionReason → строгий activeServiceContext по state.services.
export function finishGate(
  state: CabinetState,
  row: Row,
  actorId: string,
  flow: FinishFlow = defaultFlowAdapter,
  { client = false } = {},
) {
  const kit = finishKit(state, row);
  const clientService = client && row ? clientServiceAssemblyContext(state, row, actorId) : null;
  const session = !row
    ? 'Квартира не найдена'
    : clientService
      ? serviceSessionReason(state, row, actorId, 'work')
      : workSessionReason(state, row, actorId, 'work');
  const block = row ? finalStageBlock(state, row) : '';
  const packingVersionWait =
    row && !row.sealed && pendingVersionDecision(row, state.templates) ? PACKING_VERSION_WAIT : '';
  const sealed = Boolean(row?.sealed);
  const base =
    !session && !sealed && !row.problem && !block && !activeApartment(state, actorId, row.id);
  const positions = kit?.positions || [];
  const results = currentResults(row || ({} as Row), kit);
  const ready = kit ? finalReady(kit, results) : false;
  const object = objectOf(state, row);
  const signature = kit
    ? packingSignature({
        configuration: kit.snapshot,
        bound: kit.bound,
        physicalIdentities: kit.identities,
        worker: row.worker,
        number: row.number,
        floor: row.floor,
        section: row.section,
        extra: row.pairingExtras || [],
        objectName: object.name,
        objectAddress: object.address,
      })
    : null;
  const stepsDone = {
    prep: Boolean(row?.assemblyStart),
    // Последний переход: сервисная замена Hn (assembly_flow, returnHeadDevice) дописывает
    // to:'heads' — шаг снова не пройден до нового heads → devices (обычный поток пишет только
    // to:'devices', поэтому для него итог прежний).
    heads: lastTo(row?.headStageHistory) === 'devices',
    // Последний переход этапа: сервисная замена (assembly_flow, rejectPairedDevice) возвращает
    // «Устройства» записью to:'devices' — шаг снова не пройден до нового devices → tests.
    devices: lastTo(row?.deviceStageHistory) === 'tests',
    tests:
      ready &&
      ['packing', '', null, undefined].includes(row?.phase) &&
      Boolean(lastAt(row?.finishHistory, 'packing')),
  };
  // flowFirst прототипа: активен первый незавершённый этап.
  // Сервис (workCase «В работе»): упаковка не повторяется (flowInvalidate эталона сохраняет
  // шаг «Упаковка»), поэтому после повторной проверки комплекта активного этапа нет
  // (flowFirst = 5): ни автопломбы, ни новой readySnapshot. first = null НЕ означает
  // «упаковка засчитана»: это только отсутствие активного этапа в мастере. Засчитана ли
  // исходная упаковка — решает только packingEvidence в completion.ts (completeServiceWork).
  const servicePacked =
    row?.workCase?.kind === 'service' &&
    row.workCase.status === 'В работе' &&
    row.workCase.requiresRepack !== true;
  const first = sealed
    ? null
    : (['prep', 'heads', 'devices', 'tests'] as const).find((k) => !stepsDone[k]) ||
      (servicePacked ? null : 'packing');
  return {
    kit,
    results,
    first,
    reason: !kit ? 'Назначьте опубликованный шаблон' : session || block || '',
    testsActive: Boolean(kit) && base && first === 'tests',
    gate: {
      active: Boolean(kit) && base && first === 'packing' && !packingVersionWait,
      canRepeatTests: Boolean(kit) && base && first === 'packing',
      packingVersionWait,
      sealed,
      validTemplate: Boolean(kit),
      stepsDone,
      positionsComplete: positions.every((p) => flow.positionDone(state, row, p.code)),
      extras: row ? flow.extras(state, row) : 0,
      finalReady: ready,
      failuresCount: Object.keys(results.failures || {}).length,
      finalStageBlock: block,
      returnBoxBlock: row ? returnBoxBlock(row) : '',
      versionSealBlock: row ? versionSealBlock(state, row) : '',
      changeReasons: row ? changeReasons(row) : [],
      serviceWork: serviceWork(row),
      signature,
      layoutKey: kit ? layoutKey(kit.templateId, kit.snapshot.rev) : '',
      testsDoneAt: lastAt(row?.finishHistory, 'packing'),
      positions,
    },
  };
}

/** Упаковка, сверенная с текущим составом (packingSync). */
export function currentPacking(row: Row, gate: PackingGate) {
  const saved = row.packing || { ...emptyPacking(), artifacts: { signature: gate.signature } };
  return syncPacking(saved, gate);
}

/** Представление для UI: только чтение, ничего не пишет. */
export function assemblyFinishView(
  state: CabinetState,
  row: Row,
  actorId: string,
  flow: FinishFlow = defaultFlowAdapter,
  capabilities: { scenarioRun?: string } = { scenarioRun: 'unavailable' },
) {
  const g = finishGate(state, row, actorId, flow, { client: true });
  if (!g.kit) return { reason: g.reason, phase: row?.phase || null, tests: null, packing: null };
  const kit = g.kit;
  const packing = currentPacking(row, g.gate);
  // Строки проверок выключены не молча: если этап «Проверка комплекта» записан, а предыдущий
  // шаг не подтверждён (нет начала сборки и т. п.), причина видна сверху.
  const earlier =
    !g.reason && !row.sealed && ['prep', 'heads', 'devices'].includes(g.first as string)
      ? testsBlockers(g.gate)[0] || ''
      : '';
  return {
    reason: g.reason || earlier,
    phase: row.phase || null,
    sealed: Boolean(row.sealed),
    contextToken: g.kit.contextToken,
    tests: {
      ...finalChecksView(g.kit, g.results, g.testsActive),
      active: g.testsActive,
      done: g.gate.stepsDone.tests,
      blockers: testsBlockers(g.gate),
      canRepeat: !row.sealed && row.phase === 'packing' && g.gate.canRepeatTests,
      counts: {
        physicalPlanned: g.kit.positions.length,
        assigned: kit.positions.filter((p) => kit.bound[p.code]).length,
        logical: g.kit.logicalCount,
      },
    },
    packing: {
      versionWait: g.gate.packingVersionWait,
      active: g.gate.active,
      checks: packing.checks,
      enabled: packingEnabled(packing, g.gate),
      photos: packing.photos,
      windows: {
        devices: photoWindow(packing, 'devices', g.gate),
        box: photoWindow(packing, 'box', g.gate),
        sealed: photoWindow(packing, 'sealed', g.gate),
      },
      ready: {
        document: artifactReady(packing, 'document', g.gate),
        seal: artifactReady(packing, 'seal', g.gate),
        sealPdf: artifactReady(packing, 'sealPdf', g.gate),
      },
      blockers: packingBlockers(packing, g.gate),
      positions: g.kit.positions,
      done: packing.done,
      signature: g.gate.signature,
      returnBox: returnBoxView(row),
      seal: sealModel(state, row),
      document: kitDocumentModel(state, row),
    },
    // 'emulated' — демо: запуск сценария эмулирован; 'real' — реальная ручка УД;
    // 'unavailable' — ручки нет, кнопка «Запустить» недоступна с честным пояснением.
    capabilities: { scenarioRun: capabilities.scenarioRun || 'unavailable' },
  };
}

/**
 * Сброс результатов области при сбросе позиции в assembly_flow (аналог flowInvalidateV78 для
 * final_* / pack* / seal*). Мутирует переданную row внутри команды вызывающей стороны.
 */
export function invalidateFinish(row: Row) {
  delete row.finalChecks;
  // Сервисная ветка flowInvalidate эталона: шаг «Упаковка» и её доказательства сохраняются.
  if (!serviceWork(row)) delete row.packing;
  if (Array.isArray(row.finishHistory)) row.finishHistory = [...row.finishHistory];
}
