import React, { useEffect, useState } from 'react';
import { Badge, BodyS, Card, Checkbox, Note } from '@salutejs/sdds-serv';
import { PhotoThumb } from './assembly_finish/PackingPanel.jsx';
import { StagePicker, PositionTree } from './InstallerNavigation.jsx';
import { CabinetSegments } from './CabinetSegments.jsx';
import { AssemblyPreparation } from './AssemblyPreparation.jsx';
import { assemblyStages } from './assembly-route.ts';
import { AssemblyFinishStage } from './assembly_finish/AssemblyFinishStage.jsx';
import { finishFlowAdapterFrom } from './assembly_finish/projection.ts';
import { finishFlowAdapter } from './api/device-pairing.ts';
import { HeadStagePanel, DeviceStagePanel } from './HeadStagePanel.jsx';
import { FrozenDocuments } from './archive/FrozenDocuments.jsx';
import { ScenarioRecipe } from './assembly_finish/ScenarioRecipe.jsx';
import './assembly-workspace.css';
import './compact-tables.css';
import './installer-captions.css';
import { registryService } from './registry-view.ts';

const flow = finishFlowAdapterFrom(finishFlowAdapter);
const remembered = new Map();
const statusText = { passed: 'Пройдено', failed: 'Не пройдено', pending: 'Не подтверждено' };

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

function History({ title, events }) {
  if (!events.length) return null;
  return (
    <section aria-label={title}>
      <h3>{title}</h3>
      <ol>
        {events.map(({ at, text }, i) => (
          <li key={i}>
            {text}
            {at && (
              <>
                {' '}
                ·{' '}
                <time dateTime={at}>
                  {new Date(at).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' })}
                </time>
              </>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function AssemblyWorkspace({ workspace: w, apartment, model, actorId, role }) {
  const { positions, nodes, current, stages } = w,
    frozen = w.source !== 'live';
  const scope = JSON.stringify([w.objectId, w.rowId, actorId, role, w.source, current]);
  const prior = remembered.get(scope);
  const [selected, setSelected] = useState(prior?.selected || current);
  const [code, setCode] = useState(prior?.code || '');
  const [channel, setChannel] = useState(prior?.channel || '');
  useEffect(() => {
    // Сохраняется только выбор вкладки/позиции, не DTO и не решения о правах.
    remembered.set(scope, { selected, code, channel });
    if (remembered.size > 32) remembered.delete(remembered.keys().next().value);
  }, [scope, selected, code, channel]);
  const index = assemblyStages.findIndex((s) => s.key === selected),
    stage = assemblyStages[index];
  // Р-131: в сервисе отгруженного комплекта упаковка не повторяется – пломба и фото прежние.
  const serviceNoPack =
    !frozen && apartment.workCase?.kind === 'service' && apartment.workCase.status === 'В работе';
  const confirmed = assemblyStages.map((s) => stages[s.key].complete);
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
  const policy = positionStep ? chosen : stages[selected];
  const allowed = policy?.allowedActions || [];
  // Живая карточка всегда показывает этапы целиком; без права записи – только для чтения.
  const editing = !frozen;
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
    if (model.busy || !assemblyStages[i] || i === index) return;
    model.invalidate();
    setSelected(assemblyStages[i].key);
    setCode('');
    setChannel('');
  }
  return (
    <section className="installer-workspace" aria-label="Карточка наладки">
      {/* В сервисе шаги до начала работ — текущая карточка, а не отдельный
          просмотр «Последнего готового состояния»: заголовок снимка не выводится. */}
      {frozen &&
        (apartment.resident || w.source === 'missing' || !registryService(apartment).type) && (
          <header>
            <h3>{apartment.resident ? 'Архив передачи' : 'Последнее готовое состояние'}</h3>
            <p>
              {w.source === 'missing'
                ? 'Нет снимка. Состав и документы на момент готовности не сохранены.'
                : apartment.resident
                  ? 'Комплект принят жителем. Изменения в кабинете запрещены.'
                  : 'Сохранённый результат наладки доступен только для чтения.'}
            </p>
            {w.responsible && <p>Ответственный при передаче: {w.responsible}</p>}
          </header>
        )}
      <div className="installer-step-head">
        <h2>Настройка квартиры по шагам</h2>
        <span>Подтверждено {confirmed.filter(Boolean).length} из 5</span>
      </div>
      {w.accessNote && (
        <section aria-label="Доступ к наладке">
          <p>{w.accessNote}</p>
        </section>
      )}
      <StagePicker
        index={index}
        openKey={frozen ? null : current}
        confirmed={confirmed}
        notes={serviceNoPack ? { packing: 'Не требуется' } : null}
        busy={model.busy}
        onSelect={select}
      />
      <section id="assembly-content" role="tabpanel" aria-labelledby={'stage-' + selected}>
        <header className="installer-stage-title">
          <div className="installer-stage-caption">
            <h2>{stage.title}</h2>
            {!frozen && !confirmed[index] && selected !== current && !stageOpen && (
              <Badge size="s" appearance="transparent" text="Этап еще недоступен" />
            )}
          </div>
          <p>{stage.description}</p>
        </header>
        {/* Будущий этап объясняет бейдж «Этап еще недоступен»; заметка – для пройденного и
            текущего. Если плашка блокировки карточки уже называет причину, строки нет. */}
        {!frozen &&
          !write &&
          !w.resumeBlocker &&
          selected !== 'preparation' &&
          !(serviceNoPack && selected === 'packing') &&
          (confirmed[index] || selected === current) && (
            <BodyS role="note" aria-label="Только просмотр" className="installer-readonly">
              Только просмотр: {readOnlyReason(w, policy, selected, confirmed[index])}
            </BodyS>
          )}
        {selected === 'preparation' && <AssemblyPreparation {...shared} model={model} />}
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
                  <p>
                    {chosen.code} · {chosen.name}
                    {chosen.room ? ' · ' + chosen.room : ''}
                    {chosen.parent ? ' · ' + chosen.parent : ''}
                  </p>
                  <p>
                    S/N: {chosen.sn || 'Не указан'} · MAC: {chosen.mac || 'Не указан'}
                  </p>
                  {activeChannel && (
                    <p>
                      {activeChannel.name}
                      {activeChannel.room ? ' · ' + activeChannel.room : ''}
                    </p>
                  )}
                  {editing &&
                    (selected === 'heads' ? (
                      <HeadStagePanel key={chosen.code} {...shared} code={chosen.code} />
                    ) : (
                      <DeviceStagePanel
                        {...shared}
                        code={chosen.code}
                        channel={Number(activeChannel?.channel) || null}
                      />
                    ))}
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
        {['tests', 'packing'].includes(selected) &&
          !(serviceNoPack && selected === 'packing') &&
          (editing ? (
            <AssemblyFinishStage {...shared} stage={selected} flow={flow} />
          ) : selected === 'tests' ? (
            <>
              {w.checks.length ? (
                <ul>
                  {w.checks.map((c) => (
                    <li key={c.key}>
                      {c.name} · {statusText[c.status]}
                      {c.description && <p>{c.description}</p>}
                      {c.recipe && <ScenarioRecipe recipe={c.recipe} />}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>Детальные результаты проверок не сохранены.</p>
              )}
              <History title="История проверок" events={w.history} />
            </>
          ) : (
            <section aria-label="Пломба комплекта">
              {w.packing.length ? (
                <ul>
                  {w.packing.map((p) => (
                    <li key={p.key}>
                      <Checkbox disabled checked={p.checked} label={p.name} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p>Детальные отметки упаковки не сохранены.</p>
              )}
              {w.photos.map((p) => {
                const photos = apartment.packing?.photos;
                const item = p.kind === 'devices' ? photos?.devices?.[p.code] : photos?.[p.kind];
                if (!item || item.uploadedAt !== p.uploadedAt) return null;
                return (
                  <PhotoThumb
                    key={p.kind + p.code}
                    item={item}
                    title={
                      p.kind === 'sealed'
                        ? 'Коробка с наклеенной пломбой'
                        : p.code || 'Открытая коробка'
                    }
                    model={model}
                    rowId={apartment.id}
                  />
                );
              })}
              {frozen && <FrozenDocuments workspace={w} readArchive={model.readArchive} />}
            </section>
          ))}
      </section>
      <History title="История передачи" events={w.events} />
    </section>
  );
}
