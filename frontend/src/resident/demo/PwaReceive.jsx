import React, { useCallback, useRef, useState } from 'react';
import { residentApi as defaultApi } from '../resident-api.mjs';
import {
  ResidentScreen,
  failureOf,
  usePublicResource,
  useSecretPageHead,
} from '../ResidentApp.jsx';
import { receiptScreen, technicalScreen } from '../view.mjs';

// Эмуляция PWA «Салют» по ссылке получения дома (#/receive/<token>) — только демо-сборка.
// В продукте эту страницу показывает приложение Салют, а факт получения приходит в ЛК от УД.
const receiptDelay = (receipt, now = Date.now()) =>
  receipt.state === 'ready'
    ? Math.max(0, new Date(receipt.validUntil).getTime() - now) + 250
    : ['NP-20', 'NP-21'].includes(receipt.state)
      ? 60000
      : null;

export function PwaReceive({ token, api = defaultApi, onNotice }) {
  useSecretPageHead();
  const load = useCallback(
    () => (token ? api.getResidentReceipt(token) : Promise.resolve({ state: 'NP-01' })),
    [api, token],
  );
  const { data, setData, failure, setFailure, reload } = usePublicResource(load, api, receiptDelay);
  const [busyAction, setBusyAction] = useState(null);
  const busyRef = useRef(false);

  async function onAction(id) {
    if (busyRef.current || !['login', 'receive'].includes(id)) return;
    busyRef.current = true;
    setBusyAction(id);
    try {
      setData(
        await (id === 'login' ? api.loginResidentReceipt(token) : api.receiveResidentHome(token)),
      );
      setFailure(null);
    } catch (error) {
      setFailure(failureOf(error));
    } finally {
      busyRef.current = false;
      setBusyAction(null);
    }
  }

  let screen;
  if (failure?.code === 'RATE_LIMITED') screen = technicalScreen('NP-52', failure.retryAfter);
  else if (failure) screen = technicalScreen('NP-51');
  else if (!data) screen = technicalScreen('NP-50');
  else screen = receiptScreen(data);
  return (
    <ResidentScreen
      screen={screen}
      onNotice={onNotice}
      onAction={onAction}
      busyAction={busyAction}
      offline={false}
      onRetry={reload}
    />
  );
}
