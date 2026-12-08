import React, { useCallback } from 'react';
import { Badge, BodyS, BodyXS, Button, Drawer, H4, H5, TextL } from '@salutejs/sdds-serv';
import { VersionDecision } from './VersionDecision.jsx';
import { SelfAssignment } from './SelfAssignment.jsx';
import { templateStateLabel } from './presentation.mjs';

export function ApartmentPanel({ apartment, model, role, onClose }) {
  const focusHeading = useCallback((element) => {
    element?.focus();
  }, []);
  const target = apartment.changeWork?.nextTarget?.template || apartment.changeWork?.target;
  return (
    <Drawer
      isOpen
      asModal={false}
      positionFixed
      placement="right"
      width="min(35rem, 100vw)"
      height="100dvh"
      className="apartment-drawer"
      onClose={onClose}
    >
      <div role="dialog" aria-modal={false} aria-labelledby="apartment-heading">
        <aside key={apartment.id} className="apartment-panel" aria-labelledby="apartment-heading">
          <div className="panel-heading">
            <div>
              <BodyXS className="muted">Сведения о квартире</BodyXS>
              <H4
                id="apartment-heading"
                ref={focusHeading}
                role="heading"
                aria-level={2}
                tabIndex={-1}
              >
                Квартира {apartment.number}
              </H4>
              <BodyXS className="muted">
                Этаж {apartment.floor} · секция {apartment.section}
              </BodyXS>
            </div>
            <Button view="secondary" text="Закрыть сведения" onClick={onClose} />
          </div>
          <section className="facts" aria-label="Фактический комплект">
            <H5 role="heading" aria-level={3}>
              Фактический комплект
            </H5>
            <TextL>{apartment.templateLabel}</TextL>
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
            <H5 role="heading" aria-level={3}>
              {apartment.workCase ? 'Назначенные работы' : 'Изменение версии'}
            </H5>
            <Badge text={templateStateLabel(apartment)} appearance="transparent" size="s" />
            {target && (
              <BodyS className="muted target-summary">
                Целевая конфигурация: {target.name} · v{target.version}
              </BodyS>
            )}
            <VersionDecision
              key={`${role}:${apartment.id}:${model.registry.revision}`}
              model={model}
              apartment={apartment}
              role={role}
            />
          </section>
          <SelfAssignment
            key={`self:${role}:${apartment.id}:${model.registry.revision}`}
            model={model}
            apartment={apartment}
            role={role}
          />
          <BodyXS className="panel-note">
            Краткие сведения реестра. Полная карточка наладки пока не перенесена.
          </BodyXS>
        </aside>
      </div>
    </Drawer>
  );
}
