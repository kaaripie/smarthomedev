import React, { useEffect, useState } from 'react';
import { Tabs, TabItem } from '@salutejs/sdds-serv';
import { AssemblyPreparation } from './AssemblyPreparation.jsx';
import { assemblyStage, assemblyStages, serviceAssemblyStage } from './assembly-route.mjs';
import { demoBuild } from './build-mode.mjs';
import { configuration } from './template-versions.mjs';
import { AssemblyFinishStage } from './assembly_finish/AssemblyFinishStage.jsx';
import { finishFlowAdapterFrom } from './assembly_finish/projection.mjs';
import { finishFlowAdapter } from './api/device-pairing.mjs';
import { deviceStageView } from './api/device-checks.mjs';
import './assembly-workspace.css';
import './compact-tables.css';
import {
  HeadStagePanel,
  DeviceStagePanel,
  HeadStageDemoControl,
  StageSessionControls,
  useHeadStageCommands,
} from './HeadStagePanel.jsx';

const finishFlow = finishFlowAdapterFrom(finishFlowAdapter);
const FINISH = ['tests', 'packing'];

// Выбранная позиция — только UI-состояние: карточка пересоздаётся на каждой ревизии,
// а в v8.12 выбор Hn/устройства сохраняется, пока не сменились квартира или текущий этап.
const remembered = new Map();

export function AssemblyWorkspace({ apartment, model, actorId, role }) {
  const current = assemblyStage(apartment, model.registry, actorId);
  // Сервисная замена: «Не то устройство» эталона (pairingPanel → foundDeviceCard) доступно на
  // любом этапе (canWork && !sealed), поэтому вкладка «Устройства» открывает панель позиций и
  // после перехода к проверкам/упаковке. Прочие действия панели закрыты причиной сервера.
  const service = Boolean(serviceAssemblyStage(apartment, model.registry, actorId));
  // Опломбированная квартира: шаги 4–5 доступны для просмотра (документы, фото, пломба).
  const done = !current && apartment.sealed && apartment.packing ? 'packing' : null;
  const memo = remembered.get(apartment.id);
  const keep = memo && memo.current === current;
  const [selected, setSelected] = useState(keep ? memo.selected : current || done || 'preparation');
  const [code, setCode] = useState(keep ? memo.code : null);
  const [channel, setChannel] = useState(keep ? memo.channel : null);
  const commands = useHeadStageCommands(model);
  const viewModel = { ...model, busy: model.busy || commands.pending };
  useEffect(() => {
    const last = remembered.get(apartment.id);
    if (last && last.current === current) return;
    setSelected(current || done || 'preparation');
    setCode(null);
    setChannel(null);
  }, [apartment.id, current, done]);
  useEffect(() => {
    remembered.set(apartment.id, { current, selected, code, channel });
  }, [apartment.id, current, selected, code, channel]);
  if (!model.registry.technician?.work || apartment.worker !== actorId) return null;
  const snapshot = configuration(apartment, model.registry.templates);
  const rooms = Array.isArray(snapshot?.rooms) ? snapshot.rooms : [];
  const positions = Array.isArray(snapshot?.positions) ? snapshot.positions.filter(Boolean) : [];
  // Дерево v8.12 (flowTree): логические позиции по комнатам, у многоканального — узел на канал.
  const tree = deviceStageView(model.registry, apartment);
  const nodes = tree.logical.length
    ? tree.logical
    : positions.map((p) => ({
        key: p.code,
        code: p.code,
        channel: null,
        name: p.name,
        room: p.room,
      }));
  const groups = new Map(rooms.filter(Boolean).map((room) => [room.id, []]));
  for (const node of nodes) {
    const group = groups.has(node.room) ? node.room : null;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(node);
  }
  const counters = tree.counters;
  const index = assemblyStages.findIndex((s) => s.key === selected);
  const stage = assemblyStages[index];
  const position = positions.find((p) => p.code === code);
  function select(i) {
    if (viewModel.busy || !assemblyStages[i] || i === index) return;
    model.invalidate();
    setSelected(assemblyStages[i].key);
    setCode(null);
    setChannel(null);
  }
  return (
    <section className="assembly-layout" aria-label="Карточка наладки">
      <aside aria-label="Комнаты и устройства">
        <h3>Комнаты и устройства</h3>
        {tree.logical.length > 0 && (
          <p>
            <small>
              Физических приборов: {counters.physicalBound} из {counters.physicalTotal} назначено
            </small>
            <br />
            <small>
              Логических устройств: {counters.logicalDone} из {counters.logicalTotal} проверено
            </small>
          </p>
        )}
        {!positions.length && <p>В фактическом шаблоне нет списка устройств.</p>}
        {Array.from(groups, ([id, items]) => (
          <details key={id ?? 'unassigned'} open>
            <summary>{rooms.find((r) => r?.id === id)?.name || 'Без комнаты'}</summary>
            {!items.length && <small>Нет устройств</small>}
            {items.map((node) => {
              const p = positions.find((item) => item.code === node.code) || {};
              const head = p.type?.startsWith('head-');
              const mark = node.done ? '✓' : node.bound ? '●' : '○';
              const identity = node.sn
                ? `S/N: ${node.sn}`
                : node.bound
                  ? 'Подключено'
                  : 'Экземпляр не назначен';
              return (
                <button
                  key={node.key}
                  type="button"
                  aria-pressed={node.code === code && (node.channel ?? null) === (channel ?? null)}
                  disabled={viewModel.busy}
                  onClick={() => {
                    model.invalidate();
                    setCode(node.code);
                    setChannel(node.channel ?? null);
                    setSelected(head ? 'heads' : 'devices');
                  }}
                >
                  {node.code} · {node.name || p.name || p.model || 'Устройство'}
                  {node.label && <small>{node.label}</small>}
                  {p.parent && <small>Головное устройство: {p.parent}</small>}
                  {tree.logical.length > 0 && (
                    <small>
                      <span aria-hidden="true">{mark}</span> {identity}
                    </small>
                  )}
                </button>
              );
            })}
          </details>
        ))}
      </aside>
      <div className="assembly-stage">
        <h3>Наладка квартиры {apartment.number}</h3>
        {demoBuild && <HeadStageDemoControl model={viewModel} commands={commands} />}
        {commands.error && <p role="alert">{commands.error}</p>}
        <p>
          Текущий этап: {assemblyStages.find((s) => s.key === current)?.title || 'не определён'}
        </p>
        <div className="assembly-tabs">
          <Tabs aria-label="Этапы наладки" view="divider" size="s" index={index}>
            {assemblyStages.map((s, i) => (
              <TabItem
                key={s.key}
                id={`stage-${s.key}`}
                type="button"
                view="divider"
                size="s"
                itemIndex={i}
                selected={i === index}
                aria-selected={i === index}
                aria-controls="assembly-content"
                disabled={viewModel.busy}
                onIndexChange={select}
                onClick={() => select(i)}
              >
                {s.title}
              </TabItem>
            ))}
          </Tabs>
        </div>
        <section id="assembly-content" role="tabpanel" aria-labelledby={`stage-${selected}`}>
          <p>{stage.description}</p>
          {position && ['heads', 'devices'].includes(selected) && (
            <p>
              Выбранная позиция: {position.code} · {position.name || position.model}
            </p>
          )}
          {selected === 'heads' && (current === 'heads' || service) ? (
            <HeadStagePanel
              key={`${actorId}:${code}:${model.registry.revision}`}
              apartment={apartment}
              model={viewModel}
              actorId={actorId}
              role={role}
              code={code}
              commands={commands}
            />
          ) : selected === 'devices' && (current === 'devices' || service) ? (
            <DeviceStagePanel
              apartment={apartment}
              model={viewModel}
              actorId={actorId}
              role={role}
              code={code}
              channel={channel}
            />
          ) : FINISH.includes(selected) &&
            (selected === current || done || (current === 'packing' && selected === 'tests')) ? (
            <>
              {/* Отгруженная квартира (сервисная замена): пауза/возобновление — единственная
                  штатная кнопка сервисного баннера (ServicePanel, pauseWork эталона). Здесь без
                  дубля: workSessionReason ординарной сборки дал бы отключённую кнопку с
                  «Обычная сборка уже завершена». */}
              {selected === current && !apartment.shipped && (
                <StageSessionControls
                  apartment={apartment}
                  model={viewModel}
                  actorId={actorId}
                  role={role}
                />
              )}
              <AssemblyFinishStage
                stage={selected}
                apartment={apartment}
                model={viewModel}
                actorId={actorId}
                role={role}
                flow={finishFlow}
              />
            </>
          ) : selected === current || (!current && selected === 'preparation') ? (
            <AssemblyPreparation
              key={`${selected}:${code}`}
              apartment={apartment}
              model={viewModel}
              actorId={actorId}
              role={role}
            />
          ) : (
            <p>Только просмотр. Выбор вкладки не меняет этап сборки.</p>
          )}
        </section>
      </div>
    </section>
  );
}
