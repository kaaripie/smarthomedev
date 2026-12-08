import React, { useEffect, useRef } from 'react';
import { Button } from '@salutejs/sdds-serv';
import { VersionDecision } from './VersionDecision.jsx';
import { templateStateLabel } from './presentation.mjs';

export function ApartmentPanel({ apartment, model, role, onClose }) {
  const heading = useRef(null);
  useEffect(() => {
    heading.current?.focus();
  }, [apartment.id]);
  const target = apartment.changeWork?.nextTarget?.template || apartment.changeWork?.target;
  return (
    <aside className="apartment-panel" aria-labelledby="apartment-heading">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Сведения о квартире</p>
          <h2 id="apartment-heading" ref={heading} tabIndex={-1}>
            Квартира {apartment.number}
          </h2>
          <p className="muted">
            Этаж {apartment.floor} · секция {apartment.section}
          </p>
        </div>
        <Button view="secondary" text="Закрыть сведения" onClick={onClose} />
      </div>
      <section className="facts" aria-label="Фактический комплект">
        <h3>Фактический комплект</h3>
        <p className="configuration-name">{apartment.templateLabel}</p>
        <dl>
          <div>
            <dt>Версия</dt>
            <dd>{apartment.tpl ? `v${apartment.version}` : 'Не назначена'}</dd>
          </div>
          <div>
            <dt>Комплект</dt>
            <dd>{apartment.kitLabel}</dd>
          </div>
          <div>
            <dt>Отгрузка</dt>
            <dd>{apartment.deliveryLabel}</dd>
          </div>
          <div>
            <dt>Исполнитель</dt>
            <dd>{apartment.workerLabel}</dd>
          </div>
        </dl>
      </section>
      <section className="planned-work" aria-label="Состояние изменений">
        <h3>{apartment.workCase ? 'Назначенные работы' : 'Изменение версии'}</h3>
        <p className="state-label">{templateStateLabel(apartment)}</p>
        {target && (
          <p className="muted">
            Целевая конфигурация: {target.name} · v{target.version}
          </p>
        )}
        <VersionDecision
          key={`${role}:${apartment.id}:${model.registry.revision}`}
          model={model}
          apartment={apartment}
          role={role}
        />
      </section>
      <p className="panel-note">Краткие сведения реестра. Полная карточка наладки пока не перенесена.</p>
    </aside>
  );
}
