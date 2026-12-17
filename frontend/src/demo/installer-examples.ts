import type { CabinetState, HeadIdentityRecord, Row } from '../types/domain.ts';
import { assemblyManifest, headSystemPlan, preparationChecks } from '../api/assembly-start.ts';
import { headIdentityState } from '../api/work-session.ts';
import {
  hasDeviceSettings,
  settingsHash,
  positionChannels,
  physicalChannels,
} from '../api/device-models.ts';
import { captureReadyRecord } from '../archive/ready-record.ts';
import { serviceStatuses } from '../shipments_service/service-status.ts';
import { syncServiceMirror } from '../shipments_service/service-rules.ts';
import { kitDocumentModel, sealModel } from '../assembly_finish/kit-document.ts';
import { finishFlowAdapterFrom, finishGate, finishKit } from '../assembly_finish/projection.ts';
import { finishFlowAdapter } from '../api/device-pairing.ts';
import {
  completePacking,
  emptyPacking,
  recordDocument,
  recordSealPdf,
  setPackingCheck,
  uploadPhoto,
  type PackingState,
} from '../assembly_finish/packing.ts';
import {
  emptyFinalResults,
  finalCheckRows,
  recordScenarioRun,
  setFinalCheck,
  setFinalCount,
} from '../assembly_finish/final-checks.ts';

// Синтетические экземпляры нового демо. Не миграция: существующий storage не дополняется.
export function seedInstallerExamples(state: CabinetState) {
  const available = state.rows.find((row) => row.number === '102');
  if (
    available &&
    !available.started &&
    !available.sealed &&
    !available.shipped &&
    !available.resident
  )
    delete available.worker;
  for (const id of ['a3', 'a4', 'a5', 'a6', 'a7', 'a10', 'a9', 'a12']) {
    const live = state.rows.find((item) => item.id === id);
    if (!live?.snapshot?.positions?.length) continue;
    // К13 (a9): сервис отгруженного комплекта идёт по живой строке, а снимок готовности –
    // полная карточка опломбированного комплекта до сервиса (Р-05, Р-131).
    const sealedCopy =
      live.shipped && !live.sealed && live.readySnapshot
        ? { ...structuredClone(live), sealed: true }
        : null;
    for (const row of sealedCopy ? [sealedCopy, live] : [live]) {
      // Учебные квартиры a3–a7, a9, a10 и a12 назначены наладчику в демо-сиде; a6 (отгружен) и
      // a7 (у жителя) – с полной карточкой в снимке готовности (Р-05).
      const worker = row.worker as string;
      const at = row.readySnapshot?.at || '2026-11-14T08:00:00.000Z';
      const ready = Boolean(row.sealed);
      const manifest = assemblyManifest(row, state.templates);
      row.assemblyStart = {
        actorId: worker,
        at,
        revision: 0,
        templateId: row.tpl,
        templateVersion: row.version,
        token: manifest.token,
        items: manifest.items,
        total: manifest.total,
        confirmations: Object.fromEntries(preparationChecks.map((c) => [c.key, true])),
        headPlan: headSystemPlan(row.snapshot),
      };
      if (!ready) row.phase = 'heads';
      row.bound = {};
      row.headBindings = {};
      row.deviceBindings = {};
      for (const [i, p] of row.snapshot!.positions.entries()) {
        if (!ready && i === row.snapshot!.positions.length - 1) continue;
        const deviceId = 'training-unit-' + row.number + '-' + p.code;
        const info = {
          deviceId,
          model: p.model,
          sn: 'LAB-' + row.number + '-' + String(i + 1).padStart(3, '0'),
        };
        row.bound[p.code] = deviceId;
        if (p.type.startsWith('head-')) {
          row.headBindings[p.code] = { ...info, status: 'confirmed', by: worker, at };
          if (ready || (id === 'a4' && i === 0)) {
            const { token } = headIdentityState(state, row, worker, p.code);
            if (token) {
              // Учебная запись стенда в той же форме, что пишут сверка и маркировка API ЛК.
              const check: HeadIdentityRecord = {
                code: p.code,
                token,
                actorId: worker,
                at,
                revision: 0,
                templateId: row.tpl,
                templateVersion: row.version,
                deviceId: info.deviceId,
                sn: info.sn,
                model: info.model,
              };
              row.headIdentityChecks = { ...row.headIdentityChecks, [p.code]: check };
              if (ready)
                row.headMarkings = {
                  ...row.headMarkings,
                  [p.code]: {
                    ...check,
                    printed: true,
                    deviceLabel: true,
                    slotLabel: true,
                    evidence: 'manual-application-confirmation',
                  },
                };
            }
          }
        } else {
          row.deviceBindings[p.code] = {
            ...info,
            // Прибор (не головное) всегда подчинён Hn.
            head: p.parent as string,
            sessionId: 'training-' + row.number,
            actorId: worker,
            at,
            revision: 0,
          };
          const mark = { deviceId, actorId: worker, at, revision: 0 };
          if (hasDeviceSettings(p))
            row.deviceSettingsApplied = {
              ...row.deviceSettingsApplied,
              [p.code]: { ...mark, hash: settingsHash(p) },
            };
          const facts = (kinds: string[]) =>
            Object.fromEntries(kinds.map((kind) => [kind, { ...mark }]));
          if (ready || i === 2)
            row.deviceChecks = {
              ...row.deviceChecks,
              [p.code]: facts(
                ready
                  ? ['functional', 'print', 'printok', 'device', 'slot', 'done']
                  : ['functional'],
              ),
            };
          if (physicalChannels(p) > 1)
            for (const ch of positionChannels(p)) {
              if (ready || ch.index === 1)
                row.deviceChecks = {
                  ...row.deviceChecks,
                  [p.code + '~' + ch.index]: facts(
                    ready ? ['commands', 'event', 'functional', 'done'] : ['commands'],
                  ),
                };
            }
        }
      }
      if (ready) {
        row.headStageHistory = [{ from: 'heads', to: 'devices', actorId: worker, at }];
        row.deviceStageHistory = [{ from: 'devices', to: 'tests', actorId: worker, at }];
        seedPassedFinalChecks(state, row, worker, at);
        seedPacking(state, row, worker, at);
        row.finishJournal = [
          { at, text: 'Итоговые проверки завершены на учебном стенде' },
          { at, text: 'Учебный комплект опломбирован' },
        ];
        row.readySnapshot = captureReadyRecord({
          row,
          at,
          workerName: row.readySnapshot!.worker,
          document: kitDocumentModel(state, row),
          seal: sealModel(state, row),
        });
        // Р-131: учебный комплект хранит упаковку только в снимке готовности (карточка, Р-05);
        // записи упаковки в строке нет – сервис завершается по снимку, пломба та же.
        delete row.packing;
      }
    }
    if (sealedCopy) live.readySnapshot = sealedCopy.readySnapshot;
  }
  seedFailedChannelCheck(state);
  seedStartedOnPreviousVersion(state);
  seedStartedService(state);
  return state;
}

const clone = <T>(value: T): T => structuredClone(value);

/**
 * Собранный учебный комплект прошёл «Проверку комплекта» штатными функциями проверок: после
 * «Вернуть в работу» на «Упаковку» (Р-130) этап проверки остаётся подтверждённым.
 */
function seedPassedFinalChecks(state: CabinetState, row: Row, worker: string, at: string) {
  const kit = finishKit(state, row);
  if (!kit) return;
  const c = { active: true, actor: worker, now: at };
  let r = setFinalCount(kit, emptyFinalResults(), String((kit.positions || []).length), c).results;
  for (const check of finalCheckRows(kit)) {
    if (check.kind === 'scenario')
      r = recordScenarioRun(kit, r, check.key, c, {
        accepted: true,
        operationId: 'training-' + row.number + '-' + check.key,
        emulated: true,
      }).results;
    r = setFinalCheck(kit, r, check.key, true, c).results;
  }
  row.finalChecks = { contextToken: kit.contextToken, results: r };
  row.finishHistory = [
    { from: 'tests', to: 'packing', actorId: worker, at, revision: 0 },
    { from: 'packing', to: 'sealed', actorId: worker, at, revision: 0 },
  ];
}

/**
 * Р-05: упаковка учебного комплекта теми же правилами, что команды «Упаковки»: фото, документ,
 * пломба, отметки с исполнителем и временем. Бинаря фото в демо нет – только метаданные.
 */
function seedPacking(state: CabinetState, row: Row, worker: string, at: string) {
  const keep = {
    sealed: row.sealed,
    shipped: row.shipped,
    resident: row.resident,
    phase: row.phase,
  };
  Object.assign(row, { sealed: false, shipped: false, resident: false, phase: 'packing' });
  try {
    // Сеанс работы в сиде не открыт: этап упаковки активен только для этой записи.
    const gate = {
      ...finishGate(state, row, worker, finishFlowAdapterFrom(finishFlowAdapter)).gate,
      active: true,
      sealed: false,
    };
    const ctx = { actor: worker, now: at };
    const photo = { name: 'demo.jpg', type: 'image/jpeg', size: 1, takenAt: at, ref: null };
    let p: PackingState = { ...emptyPacking(), artifacts: { signature: gate.signature } };
    const step = (out: { packing: PackingState }) => (p = out.packing);
    for (const { code } of gate.positions) step(uploadPhoto(p, 'devices', code, photo, gate, ctx));
    step(setPackingCheck(p, 'pack0', true, gate, ctx));
    step(recordDocument(p, gate, ctx, row.number));
    step(setPackingCheck(p, 'pack1', true, gate, ctx));
    step(uploadPhoto(p, 'box', '', photo, gate, ctx));
    step(setPackingCheck(p, 'pack3', true, gate, ctx));
    step(recordSealPdf(p, gate, ctx, row.number));
    step(setPackingCheck(p, 'sealreceived', true, gate, ctx));
    step(setPackingCheck(p, 'sealglue', true, gate, ctx));
    step(uploadPhoto(p, 'sealed', '', photo, gate, ctx));
    step(completePacking(p, gate, ctx));
    row.packing = p;
  } finally {
    Object.assign(row, keep);
  }
}

/** Начало работ, как его записывает startAssembly: манифест, подтверждения, план головных. */
function startedBy(state: CabinetState, row: Row, at: string) {
  const manifest = assemblyManifest(row, state.templates);
  row.assemblyStart = {
    actorId: row.worker as string,
    at,
    revision: 0,
    templateId: row.tpl,
    templateVersion: row.version,
    token: manifest.token,
    items: manifest.items,
    total: manifest.total,
    confirmations: Object.fromEntries(preparationChecks.map((c) => [c.key, true])),
    headPlan: headSystemPlan(row.snapshot),
  };
}

/** Головные позиции привязаны, сверены и промаркированы (этап «Головные» пройден). */
function headsDone(state: CabinetState, row: Row, at: string, sn: (i: number) => string) {
  const worker = row.worker as string;
  row.bound = {};
  row.headBindings = {};
  for (const [i, p] of row.snapshot!.positions.entries()) {
    if (!p.type.startsWith('head-')) continue;
    const deviceId = `unit-${row.number}-${p.code}`;
    row.bound[p.code] = deviceId;
    row.headBindings[p.code] = {
      deviceId,
      model: p.model,
      sn: sn(i),
      status: 'confirmed',
      by: worker,
      at,
    };
    const { token } = headIdentityState(state, row, worker, p.code);
    if (!token) continue;
    row.headIdentityChecks = {
      ...row.headIdentityChecks,
      [p.code]: { token, actorId: worker, at } as HeadIdentityRecord,
    };
    row.headMarkings = {
      ...row.headMarkings,
      [p.code]: {
        token,
        actorId: worker,
        at,
        printed: true,
        deviceLabel: true,
        slotLabel: true,
      } as HeadIdentityRecord,
    };
  }
}

const pausedBy = (row: Row, at: string, reason: string) => {
  row.workSessionHistory = [
    {
      action: 'pause',
      actorId: row.worker as string,
      revision: 0,
      at,
      reason,
      templateId: row.tpl,
      templateVersion: row.version,
    },
  ];
};

/**
 * Квартира 402 (Наладчик 2): этап «Устройства», правая клавиша S1 (торшер) не прошла
 * проверку и записана в deviceFailures. Провал не блокирует продолжение: после паузы
 * наладчик продолжает работу и проверяет канал заново.
 */
function seedFailedChannelCheck(state: CabinetState) {
  const row = state.rows.find((item) => item.number === '402');
  if (!row?.snapshot?.positions?.length || !row.started || !row.paused) return;
  const worker = row.worker as string;
  const at = '2026-12-10T10:20:00.000Z';
  startedBy(state, row, '2026-12-10T08:30:00.000Z');
  headsDone(
    state,
    row,
    '2026-12-10T09:05:00.000Z',
    (i) => `SBX-402-${String(i + 1).padStart(4, '0')}`,
  );
  row.headStageHistory = [
    { from: 'heads', to: 'devices', actorId: worker, at: '2026-12-10T09:10:00.000Z' },
  ];
  row.phase = 'devices';
  row.deviceBindings = {};
  const mark = (deviceId: string) => ({ deviceId, actorId: worker, at, revision: 0 });
  for (const [i, p] of row.snapshot.positions.entries()) {
    if (p.type.startsWith('head-')) continue;
    const deviceId = `unit-402-${p.code}`;
    row.bound![p.code] = deviceId;
    row.deviceBindings[p.code] = {
      deviceId,
      model: p.model,
      sn: `SBX-402-${String(i + 1).padStart(4, '0')}`,
      head: p.parent as string,
      sessionId: 'pairing-402-' + p.parent,
      actorId: worker,
      at: '2026-12-10T09:40:00.000Z',
      revision: 0,
    };
    if (hasDeviceSettings(p))
      row.deviceSettingsApplied = {
        ...row.deviceSettingsApplied,
        [p.code]: { ...mark(deviceId), hash: settingsHash(p) },
      };
    const facts = (kinds: string[]) =>
      Object.fromEntries(kinds.map((kind) => [kind, { ...mark(deviceId) }]));
    if (physicalChannels(p) > 1) {
      // Левая клавиша (люстра) проверена; правая (торшер) — провал, отметки сняты.
      const [first, second] = positionChannels(p);
      row.deviceChecks = {
        ...row.deviceChecks,
        [p.code + '~' + first.index]: facts(['commands', 'event', 'functional']),
      };
      row.deviceFailures = {
        [p.code + '~' + second.index]: {
          observed:
            'По команде «Выключить» торшер остаётся включённым, событие от канала не пришло',
          deviceId,
          actorId: worker,
          at,
          revision: 0,
        },
      };
    } else {
      row.deviceChecks = {
        ...row.deviceChecks,
        [p.code]: facts(['functional', 'print', 'printok', 'device', 'slot', 'done']),
      };
    }
  }
  row.pairingHistory = [
    {
      text: 'Канал не прошёл проверку',
      detail: 'По команде «Выключить» торшер остаётся включённым, событие от канала не пришло',
      actorId: worker,
      at,
      revision: 0,
    },
  ];
  pausedBy(row, '2026-12-10T10:25:00.000Z', 'Электрик проверяет подключение торшера к S1');
}

/**
 * Квартира 503 (Наладчик 1): начата и приостановлена на «Однокомнатная» v1; пока она стояла,
 * инженер опубликовал v2 с датчиком движения в холле. Р-133: начатый комплект остаётся на своей
 * версии (v1) – решения по квартире нет, продолжение доступно без него.
 */
function seedStartedOnPreviousVersion(state: CabinetState) {
  const row = state.rows.find((item) => item.number === '503');
  const latest = state.templates.find((t) => t.id === row?.tpl && t.version === row?.version);
  if (!row || !latest?.positions?.length || !row.started || !row.paused) return;
  const added = 'Ms1';
  const previous = clone(latest);
  previous.version = latest.version - 1;
  previous.positions = previous.positions.filter((p) => p.code !== added);
  previous.scenarios = (previous.scenarios || []).filter(
    (scenario: unknown) => !JSON.stringify(scenario).includes(`"${added}"`),
  );
  if (Array.isArray(previous.pins))
    previous.pins = previous.pins.filter((pin) => !JSON.stringify(pin).includes(`"${added}"`));
  previous.publishedAt = '2026-11-02T09:00:00.000Z';
  row.version = previous.version;
  row.snapshot = previous;
  startedBy(state, row, '2026-12-09T08:40:00.000Z');
  headsDone(
    state,
    row,
    '2026-12-09T09:00:00.000Z',
    (i) => `SBX-503-${String(i + 1).padStart(4, '0')}`,
  );
  row.phase = 'heads';
  pausedBy(row, '2026-12-09T09:30:00.000Z', 'Ждём доступ в квартиру');
}

/**
 * Квартира 501 (Наладчик 1): сервис SRV-103 начат «Вернуть в работу» (Р-131) с этапа
 * «Устройства» и приостановлен – комплект К13, упаковка и пломба прежние. Пауза держит
 * общий лимит Р-19: у Наладчика 1 активна сборка квартиры 201.
 */
function seedStartedService(state: CabinetState) {
  const request = state.services?.find((item) => item.id === 'SRV-103');
  const row = state.rows.find((item) => item.id === request?.apt);
  if (!request || !row || request.status !== serviceStatuses.started || !row.worker) return;
  request.worker = row.worker;
  const pausedAt = '2026-11-26T09:15:00.000Z';
  request.pauses = [{ at: pausedAt, by: row.worker, reason: 'Нет оборудования' }];
  // K13 – сервис отгруженного комплекта приостановлен (statusAfterCommand для этой строки).
  Object.assign(row, {
    sealed: false,
    started: true,
    paused: true,
    phase: 'devices',
    kitStatus: 'K13',
  });
  pausedBy(row, pausedAt, 'Нет оборудования');
  row.finishJournal = [
    ...(row.finishJournal || []),
    {
      key: 'return-to-work',
      text: `Сервис ${request.id} начат с этапа «Устройства»: ${request.problem}`,
      reason: request.problem as string,
      to: 'devices',
      service: request.id,
      by: request.by as string,
      actorId: request.by as string,
      at: request.at as string,
      revision: 0,
    },
  ];
  syncServiceMirror(state, row.id);
}
