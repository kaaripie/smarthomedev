import { assemblyManifest, headSystemPlan, preparationChecks } from '../api/assembly-start.mjs';
import { headIdentityState } from '../api/work-session.mjs';
import {
  hasDeviceSettings,
  settingsHash,
  positionChannels,
  physicalChannels,
} from '../api/device-models.mjs';
import { captureReadyRecord } from '../archive/ready-record.mjs';
import { kitDocumentModel, sealModel } from '../assembly_finish/kit-document.mjs';

// Синтетические экземпляры нового демо. Не миграция: существующий storage не дополняется.
export function seedInstallerExamples(state) {
  const available = state.rows.find((row) => row.number === '102');
  if (
    available &&
    !available.started &&
    !available.sealed &&
    !available.shipped &&
    !available.resident
  )
    delete available.worker;
  for (const id of ['a3', 'a4', 'a5']) {
    const row = state.rows.find((item) => item.id === id);
    if (!row?.snapshot?.positions?.length) continue;
    const at = row.readySnapshot?.at || '2026-11-14T08:00:00.000Z';
    const ready = Boolean(row.sealed);
    const manifest = assemblyManifest(row, state.templates);
    row.assemblyStart = {
      actorId: row.worker,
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
    for (const [i, p] of row.snapshot.positions.entries()) {
      if (!ready && i === row.snapshot.positions.length - 1) continue;
      const deviceId = 'training-unit-' + row.number + '-' + p.code;
      const info = {
        deviceId,
        model: p.model,
        sn: 'LAB-' + row.number + '-' + String(i + 1).padStart(3, '0'),
      };
      row.bound[p.code] = deviceId;
      if (p.type.startsWith('head-')) {
        row.headBindings[p.code] = { ...info, status: 'confirmed' };
        if (ready || (id === 'a4' && i === 0)) {
          const { token } = headIdentityState(state, row, row.worker, p.code);
          if (token) {
            row.headIdentityChecks = {
              ...row.headIdentityChecks,
              [p.code]: { token, actorId: row.worker, at },
            };
            if (ready)
              row.headMarkings = {
                ...row.headMarkings,
                [p.code]: {
                  token,
                  actorId: row.worker,
                  at,
                  printed: true,
                  deviceLabel: true,
                  slotLabel: true,
                },
              };
          }
        }
      } else {
        row.deviceBindings[p.code] = {
          ...info,
          head: p.parent,
          sessionId: 'training-' + row.number,
          actorId: row.worker,
          at,
          revision: 0,
        };
        const mark = { deviceId, actorId: row.worker, at, revision: 0 };
        if (hasDeviceSettings(p))
          row.deviceSettingsApplied = {
            ...row.deviceSettingsApplied,
            [p.code]: { ...mark, hash: settingsHash(p) },
          };
        const facts = (kinds) => Object.fromEntries(kinds.map((kind) => [kind, { ...mark }]));
        if (ready || i === 2)
          row.deviceChecks = {
            ...row.deviceChecks,
            [p.code]: facts(
              ready ? ['functional', 'print', 'printok', 'device', 'slot', 'done'] : ['functional'],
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
      row.headStageHistory = [{ from: 'heads', to: 'devices', actorId: row.worker, at }];
      row.deviceStageHistory = [{ from: 'devices', to: 'tests', actorId: row.worker, at }];
      row.finishJournal = [
        { at, text: 'Итоговые проверки завершены на учебном стенде' },
        { at, text: 'Учебный комплект опломбирован' },
      ];
      row.readySnapshot = captureReadyRecord({
        row,
        at,
        workerName: row.readySnapshot.worker,
        document: kitDocumentModel(state, row),
        seal: sealModel(state, row),
      });
    }
  }
  return state;
}
