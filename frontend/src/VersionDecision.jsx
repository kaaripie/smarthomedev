import React, { useState } from 'react';
import { Button, H5, TextField } from '@salutejs/sdds-serv';
import { decisionTarget } from './decision-view.mjs';
import { serviceDecisionWait, approvalWaitText } from './template-versions.mjs';

const workLabel = (kind) =>
  kind === 'service' ? 'Сервис' : kind === 'rework' ? 'Доработка' : 'Работы по сборке';

// Тексты по фактическому исходу applyVersionDecision v8.12 (commitChange,
// replacePlannedVersionWork, nextTarget) и по статусу текущей работы (changePanel).
function existingNote(work) {
  if (work?.status === 'Применена')
    return 'Изменения конфигурации применены; выполните задания и открытые шаги наладки.';
  if (work?.status === 'Работы начаты')
    return 'Работы начаты; конфигурация изменится после подтверждения отключений.';
  return 'Фактическая конфигурация изменится только после исполнения работ.';
}

function workText(work, target) {
  switch (work.action) {
    case 'extend':
      return 'Изменения по шаблону войдут в текущие работы. Новый эпизод не создаётся.';
    case 'without-works':
      return 'Версия будет применена без работ: вмешательство наладчика не требуется.';
    case 'replace-without-works':
      return 'Неначатое задание будет отменено: сводная разница с новой версией не требует работ.';
    case 'replace':
      return (
        'Неначатое задание будет заменено сводным до v' +
        target.version +
        ': ' +
        workLabel(work.kind) +
        ' · ' +
        work.status +
        '.'
      );
    case 'continue':
      return (
        'Согласовано продолжение до v' +
        work.continuation +
        ' в безопасной точке; текущее задание (' +
        work.workStatus +
        ') не меняется, промежуточная упаковка не нужна.'
      );
    default:
      return 'Будет создано: ' + workLabel(work.kind) + ' · ' + work.status + '.';
  }
}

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
          {typeof existing.status === 'string' ? existing.status : 'Статус недоступен'}.{' '}
          {existingNote(apartment.changeWork)}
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
            Доступна {target.name} · v{target.version}. Решение назначает работы либо применяет
            версию без работ, если вмешательство наладчика не требуется.
          </p>
          <div className="actions">
            <Button
              size="s"
              text="Оставить прежнюю"
              view="secondary"
              aria-pressed={choice === 'keep'}
              disabled={model.busy || serviceDecisionWait(apartment)}
              onClick={() => choose('keep')}
            />
            <Button
              size="s"
              text="Применить новую"
              view="secondary"
              aria-pressed={choice === 'apply'}
              disabled={model.busy || serviceDecisionWait(apartment)}
              onClick={() => choose('apply')}
            />
          </div>
          {serviceDecisionWait(apartment) && <p>{approvalWaitText}</p>}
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
              size="s"
              view={preview ? 'secondary' : 'accent'}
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
                  <p>{workText(preview.work, preview.target)}</p>
                  {preview.work.requiresRepack && (
                    <p>Обязательны повторная упаковка и новая коробка.</p>
                  )}
                </>
              ) : (
                <p>Будет сохранена прежняя версия с указанным обоснованием.</p>
              )}
              {preview.preservesExistingWork && <p>Ранее назначенные работы не отменяются.</p>}
              <p>
                {preview.changesConfiguration
                  ? 'Конфигурация квартиры будет обновлена сразу; результаты и привязки сохраняются.'
                  : 'Фактическая конфигурация при сохранении решения не изменится.'}
              </p>
              <Button
                size="s"
                view="accent"
                text="Подтвердить решение"
                disabled={model.busy}
                onClick={model.confirmDecision}
              />
            </section>
          )}
          {choice && (
            <Button
              size="s"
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
