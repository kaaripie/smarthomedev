import React, { useEffect, useMemo, useState } from 'react';
import { Badge, BodyS, Card, Note } from '@salutejs/sdds-serv';
import { StagePicker, PositionTree } from './InstallerNavigation.jsx';
import { CabinetSegments } from './CabinetSegments.jsx';
import { AssemblyPreparation } from './AssemblyPreparation.jsx';
import { assemblyStages } from './assembly-route.ts';
import { AssemblyFinishStage } from './assembly_finish/AssemblyFinishStage.jsx';
import { finishFlowAdapterFrom } from './assembly_finish/projection.ts';
import { finishFlowAdapter } from './api/device-pairing.ts';
import { HeadStagePanel, DeviceStagePanel } from './HeadStagePanel.jsx';
import { CardReadOnly } from './card-readonly.jsx';
import { InstallCheckStage } from './install_check/InstallCheckStage.jsx';
import { INSTALL_STAGE_KEY, installCheckTexts } from './install_check/install-check.ts';
import './assembly-workspace.css';
import './compact-tables.css';
import './installer-captions.css';

const flow = finishFlowAdapterFrom(finishFlowAdapter);
// Р-138: шаг стороны застройщика после этапов наладки; у интегратора его нет.
const INSTALL_STAGE = Object.freeze({
  key: INSTALL_STAGE_KEY,
  title: installCheckTexts.title,
  description: 'Монтаж на объекте подтверждён по бумажной таблице комплекта.',
});
const remembered = new Map();
// Действия квартиры вне карточки и выгрузка документов снимка не делают карточку редактируемой.
const READ_ACTIONS = [
  'editParameters',
  'deleteApartment',
  'assignWorker',
  'downloadKit',
  'downloadSeal',
];

/**
 * Р-05: карточку редактирует тот, кому сервер разрешил хотя бы одно действие наладки, или
 * назначенный наладчик живой карточки: у него временно недоступные действия остаются видны
 * неактивными с причиной (другая активная квартира, пауза). Снимок и 'missing' – только чтение.
 */
export function cardEditable(w, worker) {
  if (w.source !== 'live') return false;
  if (worker && worker === w.actorId) return true;
  const actions = [
    ...w.allowedActions,
    ...Object.values(w.stages).flatMap((s) => s.allowedActions),
    ...w.positions.flatMap((p) => p.allowedActions),
  ];
  return actions.some((a) => !READ_ACTIONS.includes(a));
}

/**
 * Строка и реестр, по которым панели этапов строят ту же карточку: шаги наладки из ответа
 * сервера (снимок готовности или живая строка) и ФИО исполнителей отметок.
 */
function cardModel(model, apartment, card, source) {
  const row = { ...apartment, ...card.row };
  // Живая карточка показывает фото по ссылкам строки реестра, как раньше; в снимке – только
  // разрешённые сервером ссылки (контракт рабочего места).
  if (source !== 'snapshot' && apartment.packing) row.packing = apartment.packing;
  const registry = model.registry || {};
  const rows = registry.rows || [];
  return {
    row,
    registry: {
      ...registry,
      rows: rows.some((r) => r.id === row.id)
        ? rows.map((r) => (r.id === row.id ? row : r))
        : [...rows, row],
      // Отдельное поле: people/workers реестра остаются как есть (по ним считаются права).
      cardPeople: card.people,
    },
  };
}

// Причина, по которой этап открыт только для чтения: блокировка этапа или доступа.
function readOnlyReason(w, policy, selected, complete) {
  const blocker = Object.values(policy?.blockers || {}).find(Boolean);
  const text =
    blocker ||
    w.accessNote ||
    (selected !== w.current
      ? complete
        ? 'этап пройден'
        : 'этап ещё не открыт'
      : 'изменения доступны назначенному наладчику в активной работе');
  return text.replace(/\.$/, '');
}

export function AssemblyWorkspace({ workspace: w, apartment: listed, model: base, actorId, role }) {
  const { positions, nodes, current, stages } = w,
    fromSnapshot = w.source !== 'live';
  const view = useMemo(
    () => cardModel(base, listed, w.card, w.source),
    [base, listed, w.card, w.source],
  );
  const apartment = view.row;
  const model = { ...base, registry: view.registry };
  const readOnly = !cardEditable(w, apartment.worker);
  const scope = JSON.stringify([w.objectId, w.rowId, actorId, role, w.source, current]);
  const prior = remembered.get(scope);
  const stageList = w.installCheck ? [...assemblyStages, INSTALL_STAGE] : assemblyStages;
  // Начальный шаг – авто-выбор из DTO (openStage); выбор пользователя помнится до ремоунта.
  const opened = stageList.some((s) => s.key === w.openStage) ? w.openStage : current;
  const [picked, setSelected] = useState(prior?.selected || opened);
  // Шаг «Проверка монтажа» может исчезнуть (сменилась роль) – тогда авто-выбор.
  const selected = stageList.some((s) => s.key === picked) ? picked : opened;
  const [code, setCode] = useState(prior?.code || '');
  const [channel, setChannel] = useState(prior?.channel || '');
  useEffect(() => {
    // Сохраняется только выбор вкладки/позиции, не DTO и не решения о правах.
    remembered.set(scope, { selected, code, channel });
    if (remembered.size > 32) remembered.delete(remembered.keys().next().value);
  }, [scope, selected, code, channel]);
  const install = selected === INSTALL_STAGE_KEY && Boolean(w.installCheck);
  const index = stageList.findIndex((s) => s.key === selected),
    stage = stageList[index];
  // Р-131: в сервисе отгруженного комплекта упаковка не повторяется – пломба и фото прежние;
  // этап «Упаковка» показывает прежние отметки только для чтения (Р-05).
  const serviceNoPack =
    w.source === 'live' &&
    apartment.workCase?.kind === 'service' &&
    apartment.workCase.status === 'В работе';
  const confirmed = stageList.map((s) =>
    s.key === INSTALL_STAGE_KEY ? w.installCheck.checked : stages[s.key].complete,
  );
  const groups = new Map();
  for (const node of nodes) {
    if (!groups.has(node.room)) groups.set(node.room, []);
    groups.get(node.room).push(node);
  }
  const positionStep = selected === 'heads' || selected === 'devices';
  const matching = positions.filter((p) => p.head === (selected === 'heads'));
  const chosen = matching.find((p) => p.code === code) || matching[0];
  const channels = chosen ? nodes.filter((n) => n.code === chosen.code && n.channel) : [];
  const activeChannel = channels.find((n) => n.channel === channel) || channels[0];
  const policy = positionStep ? chosen : install ? null : stages[selected];
  const allowed = policy?.allowedActions || [];
  const write = allowed.length > 0 || (positionStep && stages[selected].allowedActions.length > 0);
  // Замена устройства доступна на любом этапе работы, но не открывает будущий этап:
  // бейдж «Этап еще недоступен» смотрит только на действия самого этапа.
  const REPLACE_ACTIONS = ['returnHeadDevice', 'rejectPairedDevice'];
  const editingActions = (list) => list.filter((a) => !REPLACE_ACTIONS.includes(a));
  const stageOpen =
    editingActions(allowed).length > 0 ||
    (positionStep && editingActions(stages[selected].allowedActions).length > 0);
  const locked = {
    ...model,
    workspace: w,
    stage: selected,
    positionPolicy: chosen,
    busy: model.busy || !write,
    replaceBusy: model.busy || !allowed.some((a) => REPLACE_ACTIONS.includes(a)),
    browsingStep: selected !== current,
  };
  const shared = { apartment, model: locked, actorId, role, workspace: w };
  const counts = {
    physicalTotal: positions.length,
    physicalBound: new Set(nodes.filter((n) => n.bound).map((n) => n.code)).size,
    logicalTotal: nodes.length,
    logicalDone: nodes.filter((n) => n.done).length,
  };
  function select(i) {
    if (model.busy || !stageList[i] || i === index) return;
    model.invalidate();
    setSelected(stageList[i].key);
    setCode('');
    setChannel('');
  }
  return (
    <CardReadOnly.Provider value={readOnly}>
      <section className="installer-workspace" aria-label="Карточка наладки">
        {w.source === 'missing' && (
          <Note
            className="installer-missing"
            view="warning"
            size="xs"
            text="Снимок готовности не сохранён: карточка показывает текущее состояние квартиры."
          />
        )}
        <div className="installer-step-head">
          <h2>Настройка квартиры по шагам</h2>
          <span>
            Подтверждено {confirmed.filter(Boolean).length} из {stageList.length}
          </span>
        </div>
        {w.accessNote && (
          <section aria-label="Доступ к наладке">
            <p>{w.accessNote}</p>
          </section>
        )}
        <StagePicker
          index={index}
          openKey={fromSnapshot ? null : current}
          confirmed={confirmed}
          stages={stageList}
          notes={serviceNoPack ? { packing: 'Не требуется' } : null}
          busy={model.busy}
          onSelect={select}
        />
        <section id="assembly-content" role="tabpanel" aria-labelledby={'stage-' + selected}>
          <header className="installer-stage-title">
            <div className="installer-stage-caption">
              <h2>{stage.title}</h2>
              {!confirmed[index] &&
                selected !== current &&
                !stageOpen &&
                !install &&
                !(serviceNoPack && selected === 'packing') && (
                  <Badge size="s" appearance="transparent" text="Этап еще недоступен" />
                )}
            </div>
            <p>{stage.description}</p>
          </header>
          {/* Будущий этап объясняет бейдж «Этап еще недоступен»; заметка – для пройденного и
            текущего. Если плашка блокировки карточки уже называет причину, строки нет. */}
          {!write &&
            !w.resumeBlocker &&
            selected !== 'preparation' &&
            !install &&
            !(serviceNoPack && selected === 'packing') &&
            (confirmed[index] || selected === current) && (
              <BodyS role="note" aria-label="Только просмотр" className="installer-readonly">
                Только просмотр: {readOnlyReason(w, policy, selected, confirmed[index])}
              </BodyS>
            )}
          {selected === 'preparation' && <AssemblyPreparation {...shared} model={model} />}
          {install && <InstallCheckStage workspace={w} model={base} />}
          {positionStep && (
            <div className="installer-columns">
              <PositionTree
                {...{ groups, positions, chosen, counters: counts }}
                channel={activeChannel?.channel || ''}
                busy={model.busy}
                onChoose={(node, head) => {
                  model.invalidate();
                  setCode(node.code);
                  setChannel(node.channel);
                  setSelected(head ? 'heads' : 'devices');
                }}
              />
              <Card orientation="vertical" className="installer-card installer-position">
                {channels.length > 0 && (
                  <div className="installer-channels">
                    <CabinetSegments
                      label="Каналы устройства"
                      items={channels.map((n) => ({
                        value: n.channel,
                        label: n.label || 'Канал ' + n.channel,
                      }))}
                      value={activeChannel.channel}
                      onChange={(v) => {
                        setCode(chosen.code);
                        setChannel(v);
                      }}
                    />
                  </div>
                )}
                {chosen ? (
                  <>
                    {selected === 'heads' ? (
                      <HeadStagePanel key={chosen.code} {...shared} code={chosen.code} />
                    ) : (
                      <DeviceStagePanel
                        {...shared}
                        code={chosen.code}
                        channel={Number(activeChannel?.channel) || null}
                      />
                    )}
                  </>
                ) : (
                  <p>Нет позиций этого этапа.</p>
                )}
              </Card>
            </div>
          )}
          {serviceNoPack && selected === 'packing' && (
            <Note
              className="installer-service-pack"
              size="xs"
              view="info"
              text="Сервис: повторная упаковка не требуется, пломба и фото прежние. После проверки комплекта завершите сервис в блоке «Сервис»."
            />
          )}
          {['tests', 'packing'].includes(selected) && (
            <CardReadOnly.Provider value={readOnly || (serviceNoPack && selected === 'packing')}>
              <AssemblyFinishStage {...shared} stage={selected} flow={flow} />
            </CardReadOnly.Provider>
          )}
        </section>
      </section>
    </CardReadOnly.Provider>
  );
}
