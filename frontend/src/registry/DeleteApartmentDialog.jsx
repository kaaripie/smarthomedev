import React, { useState } from 'react';
import { ConfirmDialog } from '../ui/ConfirmDialog.jsx';
import { deleteApartmentTexts as texts } from './apartment-delete.ts';

// Р-03: подтверждение удаления квартиры. Окно помнит ревизию, на которой открыто: если данные
// изменились, сервер отвечает 409 и ничего не удаляет. run – useRegistry.runApi (ошибку
// показывает уведомлением, реестр перечитывает после успеха).
export function DeleteApartmentDialog({
  apartment,
  revision,
  role,
  run,
  onClose,
  onDone,
  onFailed,
}) {
  const [busy, setBusy] = useState(false);
  async function confirm() {
    setBusy(true);
    let failed = false;
    const result = await run(async (api) => {
      try {
        return await api.deleteApartment({
          role,
          apartmentId: apartment.id,
          expectedRevision: revision,
        });
      } catch (error) {
        failed = true;
        throw error;
      }
    });
    setBusy(false);
    if (result) onDone(result.message);
    else if (failed) onFailed();
  }
  return (
    <ConfirmDialog
      id="apartment-delete"
      title={texts.title(apartment.number)}
      text={texts.body}
      cancelLabel={texts.cancel}
      confirmLabel={texts.confirm}
      busy={busy}
      onConfirm={confirm}
      onClose={onClose}
    />
  );
}
