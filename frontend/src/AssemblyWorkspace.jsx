import { NegativeNotice } from './notify.jsx';
import React, { useEffect, useState } from 'react';
import { finishGate } from './assembly_finish/projection.mjs';
import { StagePicker, PositionTree } from './InstallerNavigation.jsx';
import { CabinetSegments } from './CabinetSegments.jsx';
import { Button, Card } from '@salutejs/sdds-serv';

import { AssemblyPreparation } from './AssemblyPreparation.jsx';
import { assemblyStage, assemblyStages, serviceAssemblyStage } from './assembly-route.mjs';
import { configuration } from './template-versions.mjs';
import { reworkInProgress } from './returns/episode.mjs';
import { AssemblyFinishStage } from './assembly_finish/AssemblyFinishStage.jsx';
import { finishFlowAdapterFrom } from './assembly_finish/projection.mjs';
import { finishFlowAdapter } from './api/device-pairing.mjs';
import { deviceStageView } from './api/device-checks.mjs';
import './assembly-workspace.css';
import './compact-tables.css';
import { HeadStagePanel, DeviceStagePanel, useHeadStageCommands } from './HeadStagePanel.jsx';

const finishFlow = finishFlowAdapterFrom(finishFlowAdapter);
const FINISH = ['tests', 'packing'];

// Выбранная позиция — только UI-состояние: карточка пересоздаётся на каждой ревизии,
// а в v8.12 выбор Hn/устройства сохраняется, пока не сменились квартира или текущий этап.
const remembered = new Map();

export function AssemblyWorkspace({ apartment, model, actorId, role }) {
  const routed = assemblyStage(apartment, model.registry, actorId);
  const legacyHead =
    !routed &&
    apartment.started &&
    !apartment.sealed &&
    !apartment.shipped &&
    !apartment.phase &&
    !apartment.assemblyStart &&
    !apartment.workCase &&
    !apartment.changeWork &&
    Object.keys(apartment.headBindings || {}).length > 0;
  const current = routed || (legacyHead ? 'heads' : null);
  // Сервисная замена: «Заменить устройство» эталона (pairingPanel → foundDeviceCard) доступно на
  // любом этапе (canWork && !sealed), поэтому вкладка «Устройства» открывает панель позиций и
  // после перехода к проверкам/упаковке. Прочие действия панели закрыты причиной сервера.
  const service = Boolean(serviceAssemblyStage(apartment, model.registry, actorId));
  // Опломбированная квартира: шаги 4–5 доступны для просмотра (документы, фото, пломба).
  const done =
    !current && apartment.sealed && (apartment.packing || apartment.hasReadySnapshot)
      ? 'packing'
      : null;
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
  if (
    !model.registry.technician?.work ||
    apartment.worker !== actorId ||
    (apartment.workCase?.kind === 'service' && !service) ||
    (!service && apartment.shipped) ||
    (!current && !done)
  )
    return null;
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
    if (assemblyStages[i].key === 'packing' && proof.gate.packingVersionWait) return;
    model.invalidate();
    setSelected(assemblyStages[i].key);
    setCode(null);
    setChannel(null);
  }
  const proof = finishGate(model.registry, apartment, actorId, finishFlow, { client: true });
  const flags = proof.gate.stepsDone;
  const sealedProof = Boolean(apartment.sealed && apartment.hasReadySnapshot && !service);
  const confirmed = [flags.prep, flags.heads, flags.devices, flags.tests, sealedProof].map(
    (v) => sealedProof || Boolean(v),
  );
  const openKey = current || (done ? null : assemblyStages[confirmed.findIndex((v) => !v)]?.key);
  const positionStep = ['heads', 'devices'].includes(selected);
  const chosen =
    position ||
    positions.find((p) => Boolean(p.type?.startsWith('head-')) === (selected === 'heads'));

  const channels = nodes.filter((n) => n.code === chosen?.code && n.channel);
  const readonly = selected !== current && !(service && positionStep);
  const locked = {
    ...viewModel,
    busy: viewModel.busy || readonly,
    replaceBusy:
      viewModel.busy || (readonly && !(current && positionStep && reworkInProgress(apartment))),
    browsingStep: readonly && openKey && selected !== openKey,
  };
  const shared = { apartment, actorId, role, model: locked };
  return (
    <section className="installer-workspace" aria-label="Карточка наладки">
      <div className="installer-step-head">
        <h2>Настройка квартиры по шагам</h2>
        <span>Подтверждено {confirmed.filter(Boolean).length} из 5</span>
      </div>
      {proof.gate.packingVersionWait && selected !== 'packing' && (
        <p role="note">{proof.gate.packingVersionWait}</p>
      )}
      <StagePicker
        packingBlocked={Boolean(proof.gate.packingVersionWait)}
        index={index}
        openKey={openKey}
        confirmed={confirmed}
        busy={viewModel.busy}
        onSelect={select}
      />
      <section id="assembly-content" role="tabpanel" aria-labelledby={'stage-' + selected}>
        {readonly && openKey && selected !== openKey && (
          <p className="installer-hint">
            Можно просмотреть этап. Для выполнения вернитесь к первому неподтверждённому:{' '}
            <Button
              size="s"
              view="clear"
              type="button"
              onClick={() => select(assemblyStages.findIndex((s) => s.key === openKey))}
            >
              {assemblyStages.find((s) => s.key === openKey)?.title}
            </Button>
          </p>
        )}
        <header className="installer-stage-title">
          <h2>{stage.title}</h2>
          <p>{stage.description}</p>
        </header>
        {commands.error && <NegativeNotice text={commands.error} />}
        {selected === 'preparation' && <AssemblyPreparation {...shared} completed={flags.prep} />}
        {positionStep && (
          <div className="installer-columns">
            <PositionTree
              {...{ groups, rooms, positions, chosen, channel, counters, apartment }}
              busy={viewModel.busy}
              onChoose={(node, head) => {
                model.invalidate();
                setCode(node.code);
                setChannel(node.channel ?? null);
                setSelected(head ? 'heads' : 'devices');
              }}
            />
            <Card orientation="vertical" className="installer-card installer-position">
              {selected === 'devices' && channels.length > 0 && (
                <div className="installer-channels">
                  <CabinetSegments
                    label="Каналы устройства"
                    items={channels.map((n) => ({ value: n.channel, label: n.label || n.name }))}
                    value={channel ?? channels[0].channel}
                    onChange={(next) => {
                      setChannel(next);
                      setCode(chosen.code);
                    }}
                  />
                </div>
              )}
              {selected === 'heads' ? (
                <HeadStagePanel
                  key={actorId + ':' + chosen?.code + ':' + model.registry.revision}
                  {...shared}
                  code={chosen?.code}
                  commands={commands}
                />
              ) : (
                <DeviceStagePanel {...shared} code={chosen?.code} channel={channel} />
              )}
            </Card>
          </div>
        )}
        {FINISH.includes(selected) && (
          <AssemblyFinishStage stage={selected} {...shared} flow={finishFlow} />
        )}
      </section>
    </section>
  );
}
