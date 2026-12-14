import React from 'react';
import { BodyS, H5 } from '@salutejs/sdds-serv';
import './work-basis.css';

const when = (at) =>
  at && Number.isFinite(Date.parse(at))
    ? new Date(at).toLocaleString('ru-RU', {
        timeZone: 'Europe/Moscow',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

// Шапка карточки в доработке и в работе по изменению: кто назначил, когда и что менять.
// Данные — workspace.workBasis с сервера; пустое основание показывается явно (это блокировка).
export function WorkBasis({ items }) {
  return (
    <section className="work-basis" aria-label="Основание работ">
      {items.map((item) => (
        <div key={item.kind + item.id} className="work-basis-item" data-kind={item.kind}>
          <H5 role="heading" aria-level={3}>
            Основание: {item.title.toLocaleLowerCase('ru-RU')} · {item.id}
          </H5>
          <BodyS className="work-basis-reason">
            {item.reason || 'Основание не указано. Выполнять работы нельзя.'}
          </BodyS>
          <BodyS className="muted">
            Назначил: {item.author}
            {when(item.at) && (
              <>
                {' · '}
                <time dateTime={item.at}>{when(item.at)}</time>
              </>
            )}
          </BodyS>
        </div>
      ))}
    </section>
  );
}
