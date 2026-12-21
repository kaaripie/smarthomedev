// Demo-only composition: начальное состояние нового демо и демосброса. Синтетические шаблоны
// t1/t2 подключаются только здесь; общий migrateRegistryState получает их параметром и сид
// не импортирует, поэтому HTTP-сборка этот модуль и demo-templates не содержит.
import { seed } from '../domain.ts';
import { shipmentRecord } from '../shipments_service/shipment-rules.ts';
import { seedDemoServices } from '../shipments_service/service-seed.ts';
import { seedArchiveRecords } from '../archive/demo-fixtures.ts';
import { migrateRegistryState, objectId } from '../api/registry-state.ts';
import { demoCodeLedger, demoTemplateContent } from '../api/demo-templates.ts';
import { seedInstallerExamples } from './installer-examples.ts';
import { demoSeedVersion } from './seed-version.ts';

const clone = <T>(value: T): T => structuredClone(value);

export function freshCabinetState() {
  return seedInstallerExamples(initialRegistryState());
}

export function initialRegistryState() {
  // Новое демо и демосброс получают содержательные шаблоны эталона v8.12 (состав, настройки, план,
  // сценарии, проверки); снимки назначенных квартир снимаются с них же. Сохранённые состояния
  // migrateRegistryState не дополняет: начатые квартиры остаются со своим снимком.
  const state = migrateRegistryState(
    { schema: 1, revision: 0, rows: seed },
    { templateContent: demoTemplateContent },
  );
  state.demoSeedVersion = demoSeedVersion;
  state.codeLedger = clone(demoCodeLedger);
  for (const row of state.rows) {
    const alreadyAssembled = row.sealed;
    if (!row.worker || !(row.started || row.paused || alreadyAssembled)) continue;
    row.assignmentHistory = [
      {
        action: 'assign',
        actorId: 'rp',
        workerId: row.worker,
        revision: 0,
        at: '2026-11-12T09:00:00Z',
      },
    ];
    if (alreadyAssembled)
      row.assignmentHistory.push({
        action: 'assembled',
        actorId: row.worker,
        workerId: row.worker,
        workerName: row.worker === 'w1' ? 'Наладчик 1' : 'Наладчик 2',
        revision: 0,
        at: '2026-11-15T12:00:00Z',
      });
  }
  // Only a new demo or explicit reset receives invented handover records. Existing stored
  // workspaces keep their own history; a missing historical event is never backfilled as fact.
  state.shipments = [
    { apartmentIds: ['a6', 'a7'], date: '2026-11-16', basis: 'Учебный акт передачи №1' },
    { apartmentIds: ['a9'], date: '2026-11-23', basis: 'Учебный акт передачи №2' },
    { apartmentIds: ['a12'], date: '2026-12-02', basis: 'Учебный акт передачи №3' },
  ].map(({ apartmentIds, date, basis }, i) => {
    const rows = state.rows.filter((row) => apartmentIds.includes(row.id));
    rows.forEach((row) => Object.assign(row, { shipdate: date, basis }));
    return shipmentRecord({
      id: 'demo-handover-' + (i + 1),
      objectId,
      date,
      basis,
      rows,
      actorId: 'rp',
      at: date + 'T09:00:00Z',
    });
  });
  // Р-138 «Проверка монтажа»: 302 подтверждена менеджером, 401 (у жителя) – администратором;
  // 303 отгружена без отметки – приглашение жителю пока недоступно.
  for (const [id, mark] of [
    ['a6', { at: '2026-11-18T08:40:00Z', by: 'manager' }],
    ['a7', { at: '2026-11-17T12:15:00Z', by: 'admin' }],
  ] as const) {
    const row = state.rows.find((item) => item.id === id);
    if (row) row.installCheck = { ...mark };
  }
  seedArchiveRecords(state);
  return seedDemoServices(state);
}
