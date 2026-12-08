import React, { useState } from 'react';
import { Button, H5, TextField } from '@salutejs/sdds-serv';
import { decisionTarget } from './decision-view.mjs';

const workLabel = (kind) =>
  kind === 'service' ? 'Сервис' : kind === 'rework' ? 'Доработка' : 'Работы по сборке';

export function VersionDecision({ model, apartment, role }) {
  // Право решения выдаёт сервер (v8.12 allow('engineer') по всем ролям учётной записи), а не
  // основная роль сессии; при отсутствии флага — только чтение.
  const engineer = model.registry.capabilities?.[role]?.versionDecision === true;
  const [choice, setChoice] = useState('');
  const [reason, setReason] = useState('');
  const pending = apartment.templateState?.key === 'decision';
  const target = decisionTarget(apartment, model.registry.templates);
  // Отдельная сервисная заявка (workCase без workId) – не работа по изменению версии.
  const existing =
    apartment.workCase && (apartment.workCase.kind !== 'service' || apartment.workCase.workId)
      ? apartment.workCase
      : null;
  const command = model.decision?.request;
  const preview =
    command?.rowId === apartment.id &&
    command.role === role &&
    command.targetId === target?.id &&
    command.choice === choice &&
    command.reason === reason
      ? model.decision.result
      : null;
  if (!existing && !(engineer && pending)) return null;
  function choose(value) {
    if (value === choice) return;
    model.invalidate();
    setChoice(value);
    setReason('');
  }
  return (
    <section className="version-decision" aria-label="Решение по версии шаблона">
      {existing && (
        <p>
          Статус работ:{' '}
          {typeof existing.status === 'string' ? existing.status : 'Статус недоступен'}. Фактическая
          конфигурация изменится только после исполнения работ.
        </p>
      )}
      {engineer && pending && !target && (
        <p role="status">Целевая версия недоступна. Обновите данные перед решением.</p>
      )}
      {engineer && target && (
        <>
          <H5 role="heading" aria-level={3}>
            Решение инженера по версии
          </H5>
          <p>
            Доступна {target.name} · v{target.version}. Решение назначает работы, но не выполняет
            обновление комплекта.
          </p>
          <div className="actions">
            <Button
              text="Оставить прежнюю"
              view={choice === 'keep' ? 'accent' : 'secondary'}
              aria-pressed={choice === 'keep'}
              disabled={model.busy}
              onClick={() => choose('keep')}
            />
            <Button
              text="Применить новую"
              view={choice === 'apply' ? 'accent' : 'secondary'}
              aria-pressed={choice === 'apply'}
              disabled={model.busy}
              onClick={() => choose('apply')}
            />
          </div>
          {choice === 'keep' && (
            <div className="decision-reason">
              <span className="field-label">Обоснование сохранения прежней версии</span>
              <TextField
                aria-label="Обоснование сохранения прежней версии"
                aria-required="true"
                value={reason}
                onChange={(event) => {
                  model.invalidate();
                  setReason(event.target.value);
                }}
              />
            </div>
          )}
          {choice && (
            <Button
              text="Проверить последствия решения"
              disabled={model.busy || (choice === 'keep' && !reason.trim())}
              onClick={() =>
                model.prepareDecision({
                  role,
                  rowId: apartment.id,
                  targetId: target.id,
                  choice,
                  reason,
                })
              }
            />
          )}
          {preview && (
            <section className="confirmation" aria-label="Подтверждение решения инженера">
              <H5 role="heading" aria-level={4}>
                Последствия решения
              </H5>
              <p>
                Фактически: {preview.source.name} · v{preview.source.version}. Новая версия:{' '}
                {preview.target.name} · v{preview.target.version}.
              </p>
              {preview.work ? (
                <>
                  <p>
                    {preview.work.action === 'continue'
                      ? 'Продолжение существующих работ'
                      : 'Будет создано'}
                    : {workLabel(preview.work.kind)} · {preview.work.status}.
                  </p>
                  {preview.work.requiresRepack && (
                    <p>Обязательны повторная упаковка и новая коробка.</p>
                  )}
                  {preview.work.requiresDeveloperConfirmation && (
                    <p>
                      Сервис требует подтверждения РП застройщика. Этот шаг не подтверждает заявку и
                      не разрешает начать работы.
                    </p>
                  )}
                </>
              ) : (
                <p>Будет сохранена прежняя версия с указанным обоснованием.</p>
              )}
              {preview.preservesExistingWork && <p>Ранее назначенные работы не отменяются.</p>}
              <p>Фактическая конфигурация при сохранении решения не изменится.</p>
              <Button
                text="Подтвердить решение"
                disabled={model.busy}
                onClick={model.confirmDecision}
              />
            </section>
          )}
          {choice && (
            <Button
              className="decision-cancel"
              view="secondary"
              text="Отменить решение"
              disabled={model.busy}
              onClick={() => {
                model.invalidate();
                setChoice('');
                setReason('');
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
