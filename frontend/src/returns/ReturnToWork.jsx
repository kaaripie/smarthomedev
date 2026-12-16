import React, { useEffect, useState } from 'react';
import { BodyM, BodyS, Button, TextArea } from '@salutejs/sdds-serv';
import { NegativeNotice } from '../notify.jsx';
import { RegistrySelect } from '../registry/RegistrySelect.jsx';
import { CabinetModal } from '../ui/CabinetModal.jsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.jsx';
import { RETURN_TEXTS, SERVICE_RETURN_TEXTS } from './return-texts.ts';
import './return-to-work.css';

/**
 * «Вернуть в работу»: кнопка карточки для администратора, РП интегратора и инженера.
 * К5 до отгрузки (Р-130): причина, наладчик (по умолчанию прежний), этап (по умолчанию
 * «Упаковка»), подтверждение о повторной упаковке. К9 – сервис (Р-131): описание работ,
 * наладчик, этап без «Упаковки», подтверждение без фразы об упаковке. Проверки – в API ЛК.
 */
export function ReturnToWork({ apartment, model }) {
  const [view, setView] = useState(null);
  const [step, setStep] = useState(null);
  const [reason, setReason] = useState('');
  const [worker, setWorker] = useState('');
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const { revision, objectId } = model.registry;
  const workers = model.registry.workers || [];
  const read = model.readReturnToWork;
  useEffect(() => {
    let live = true;
    if (read)
      read({ rowId: apartment.id })
        .then((result) => {
          if (!live || result.revision !== revision) return;
          if (result.rowId !== apartment.id || result.objectId !== objectId) {
            setError('Состояние комплекта изменилось. Обновите карточку.');
            return;
          }
          setError('');
          setView(result);
        })
        .catch((failure) => live && setError(failure.message));
    return () => {
      live = false;
    };
  }, [read, revision, objectId, apartment.id]);
  if (error) return <NegativeNotice text={error} />;
  if (!view?.canReturn) return null;
  const T = view.mode === 'service' ? SERVICE_RETURN_TEXTS : RETURN_TEXTS;
  const open = () => {
    setReason('');
    setWorker(view.defaultWorker || '');
    setStage(view.defaultStage);
    setStep('form');
  };
  const close = () => setStep(null);
  const valid = Boolean(reason.trim()) && workers.some((p) => p.id === worker) && stage;
  const stageName = view.stages.find((s) => s.value === stage)?.label || '';
  const workerName = workers.find((p) => p.id === worker)?.name || '';
  async function confirm() {
    const result = await model.runApi((api) =>
      api.returnToWork({
        rowId: apartment.id,
        expectedRevision: view.revision,
        reason: reason.trim(),
        workerId: worker,
        stage,
      }),
    );
    if (result) close();
    else setStep('form');
  }
  return (
    <>
      <Button size="s" view="secondary" text={T.action} disabled={model.busy} onClick={open} />
      {step === 'form' && (
        <CabinetModal
          id="return-to-work"
          title={T.title(apartment.number)}
          className="return-modal"
          bodyClassName="return-modal-body"
          footerClassName="return-modal-footer"
          onClose={close}
          as="form"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) setStep('confirm');
          }}
          footer={
            <>
              <Button size="s" view="secondary" type="button" text={T.cancel} onClick={close} />
              <Button size="s" view="accent" type="submit" text={T.next} disabled={!valid} />
            </>
          }
        >
          <BodyS className="muted">{T.lead}</BodyS>
          <TextArea
            label={T.reason}
            aria-label={T.reason}
            labelPlacement="outer"
            rows={3}
            required
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <RegistrySelect
            label={T.worker}
            value={worker}
            placeholder="Выберите"
            options={workers.map((p) => ({ value: p.id, label: p.name }))}
            onChange={setWorker}
          />
          <RegistrySelect label={T.stage} value={stage} options={view.stages} onChange={setStage} />
        </CabinetModal>
      )}
      {step === 'confirm' && (
        <ConfirmDialog
          id="return-to-work-confirm"
          title={T.confirmTitle(apartment.number)}
          text={T.confirmText}
          cancelLabel={T.back}
          confirmLabel={T.action}
          busy={model.busy}
          onConfirm={confirm}
          onClose={() => setStep('form')}
        >
          <BodyM className="return-summary">
            {T.summary(stageName, workerName)}
            <br />
            {T.reasonLine(reason.trim())}
          </BodyM>
        </ConfirmDialog>
      )}
    </>
  );
}
