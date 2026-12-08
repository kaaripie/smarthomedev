import React, { useState } from 'react';
import { BodyS, Button, H5 } from '@salutejs/sdds-serv';
import { AssemblyPreparation } from './AssemblyPreparation.jsx';
import { assemblyStage, assemblyStages } from './assembly-route.mjs';

export function AssemblyWorkspace({ apartment, model, actorId, role }) {
  const current = assemblyStage(apartment);
  const [selected, setSelected] = useState(current);
  if (role !== 'tech' || apartment.worker !== actorId) return null;
  const stage = assemblyStages.find((item) => item.key === selected);
  const currentStage = assemblyStages.find((item) => item.key === current);
  const currentView = selected === current;
  function select(key) {
    model.invalidate();
    setSelected(key);
  }
  return (
    <section className="confirmation" aria-label="Карточка наладки">
      <H5 role="heading" aria-level={3}>
        Карточка наладки
      </H5>
      <BodyS>
        Реализована часть рабочих действий. Просмотр этапов не меняет прогресс сборки.
      </BodyS>
      {currentStage ? (
        <BodyS>{`Текущий этап: ${currentStage.title}.`}</BodyS>
      ) : (
        <BodyS>
          Текущий этап обычной наладки не определён или недоступен. Существующие рабочие
          действия сохраняют собственные проверки и блокировки.
        </BodyS>
      )}
      <nav className="actions" aria-label="Этапы наладки">
        {assemblyStages.map((item, index) => (
          <Button
            key={item.key}
            text={`${index + 1}. ${item.title}`}
            view={selected === item.key ? 'primary' : 'secondary'}
            aria-current={current === item.key ? 'step' : undefined}
            aria-pressed={selected === item.key}
            disabled={model.busy}
            onClick={() => select(item.key)}
          />
        ))}
      </nav>
      {stage && <BodyS>{stage.description}</BodyS>}
      {!currentView && (
        <>
          <BodyS>
            Режим просмотра. Изменяющие действия этого этапа недоступны. Переход не означает
            выполнение или завершение этапа.
          </BodyS>
          <Button
            text="Вернуться к текущей работе"
            view="secondary"
            disabled={model.busy}
            onClick={() => select(current)}
          />
        </>
      )}
      {currentView && (
        <>
          {current && !['preparation', 'heads'].includes(current) && (
            <BodyS>
              Действия текущего этапа ещё не перенесены. Ниже доступны существующие рабочие
              блоки; допустимость каждого действия проверяет API.
            </BodyS>
          )}
          <AssemblyPreparation
            key={`${actorId}:${selected}`}
            apartment={apartment}
            model={model}
            actorId={actorId}
            role={role}
          />
        </>
      )}
    </section>
  );
}
