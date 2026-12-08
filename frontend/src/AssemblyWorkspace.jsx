import React, { useEffect, useState } from 'react';
import { Tabs, TabItem } from '@salutejs/sdds-serv';
import { AssemblyPreparation } from './AssemblyPreparation.jsx';
import { assemblyStage, assemblyStages } from './assembly-route.mjs';
import { demoBuild } from './build-mode.mjs';
import { configuration } from './template-versions.mjs';
import './assembly-workspace.css';
import './compact-tables.css';
import {
  HeadStagePanel,
  DeviceStagePanel,
  HeadStageDemoControl,
  useHeadStageCommands,
} from './HeadStagePanel.jsx';

export function AssemblyWorkspace({ apartment, model, actorId, role }) {
  const current = assemblyStage(apartment);
  const [selected, setSelected] = useState(current || 'preparation');
  const [code, setCode] = useState(null);
  const commands = useHeadStageCommands(model);
  const viewModel = { ...model, busy: model.busy || commands.pending };
  useEffect(() => {
    setSelected(current || 'preparation');
    setCode(null);
  }, [apartment.id, current]);
  if (role !== 'tech' || apartment.worker !== actorId) return null;
  const snapshot = configuration(apartment, model.registry.templates);
  const rooms = Array.isArray(snapshot?.rooms) ? snapshot.rooms : [];
  const positions = Array.isArray(snapshot?.positions) ? snapshot.positions.filter(Boolean) : [];
  const groups = new Map(rooms.filter(Boolean).map((room) => [room.id, []]));
  for (const p of positions) {
    const group = groups.has(p.room) ? p.room : null;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(p);
  }
  const index = assemblyStages.findIndex((s) => s.key === selected);
  const stage = assemblyStages[index];
  const position = positions.find((p) => p.code === code);
  function select(i) {
    if (viewModel.busy || !assemblyStages[i] || i === index) return;
    model.invalidate();
    setSelected(assemblyStages[i].key);
    setCode(null);
  }
  return (
    <section className="assembly-layout" aria-label="Карточка наладки">
      <aside aria-label="Комнаты и устройства">
        <h3>Комнаты и устройства</h3>
        {!positions.length && <p>В фактическом шаблоне нет списка устройств.</p>}
        {Array.from(groups, ([id, items]) => (
          <details key={id ?? 'unassigned'} open>
            <summary>{rooms.find((r) => r?.id === id)?.name || 'Без комнаты'}</summary>
            {!items.length && <small>Нет устройств</small>}
            {items.map((p, i) => (
              <button
                key={`${p.code}:${i}`}
                type="button"
                aria-pressed={p.code === code}
                disabled={viewModel.busy}
                onClick={() => {
                  model.invalidate();
                  setCode(p.code);
                  setSelected(p.type?.startsWith('head-') ? 'heads' : 'devices');
                }}
              >
                {p.code} · {p.name || p.model || 'Устройство'}
                {p.parent && <small>Головное устройство: {p.parent}</small>}
              </button>
            ))}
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
          {selected === current && current === 'heads' ? (
            <HeadStagePanel
              key={`${actorId}:${code}:${model.registry.revision}`}
              apartment={apartment}
              model={viewModel}
              actorId={actorId}
              role={role}
              code={code}
              commands={commands}
            />
          ) : selected === current && current === 'devices' ? (
            <DeviceStagePanel
              apartment={apartment}
              model={viewModel}
              actorId={actorId}
              role={role}
              code={code}
            />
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
