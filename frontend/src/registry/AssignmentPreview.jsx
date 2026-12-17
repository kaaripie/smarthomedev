import React from 'react';
import { Button, H4 } from '@salutejs/sdds-serv';
import { RegistrySelect as Pick } from './RegistrySelect.jsx';

const TITLES = {
  template: 'Назначение шаблона',
  worker: 'Назначение наладчика',
  'release-worker': 'Снять назначение',
  'clear-template': 'Снять шаблон',
};
const RELEASE = ['release-worker', 'clear-template'];

/**
 * Предпросмотр назначения (ответ previewAssignment API ЛК) и подтверждение – один для реестра
 * и шапки карточки квартиры (Р-134): правила доступности считает только сервер.
 */
export function AssignmentPreview({ preview, target, onTarget, options, onCommit, onCancel }) {
  const allowed = preview.items.filter((a) => a.eligible).length;
  const release = RELEASE.includes(preview.kind);
  return (
    <section className="confirmation" aria-label="Подтверждение назначения">
      <H4 id="assignment-preview-title" role="heading" aria-level={2}>
        {TITLES[preview.kind]}
      </H4>
      <p>
        Выбрано: {preview.items.length}. Доступно: {allowed}. Исключено:{' '}
        {preview.items.length - allowed}.
      </p>
      <ul>
        {preview.items.map((a) => (
          <li key={a.id}>
            Квартира {a.number}: {a.reason || 'Доступна'}
          </li>
        ))}
      </ul>
      {!release && (
        <Pick label="Новое значение" value={target} options={options} onChange={onTarget} />
      )}
      <p>Исключённые квартиры не изменятся. Назначение заменится только у доступных квартир.</p>
      <div className="actions">
        <Button
          size="s"
          view="accent"
          text={release ? 'Подтвердить снятие' : 'Подтвердить назначение'}
          disabled={(!target && !release) || !allowed}
          onClick={onCommit}
        />
        <Button size="s" view="secondary" text="Отмена" onClick={onCancel} />
      </div>
    </section>
  );
}
