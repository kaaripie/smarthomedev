import React, { createContext, useCallback, useContext, useRef } from 'react';
import { useNotifications } from '@salutejs/sdds-serv';
import CloseOutline from '@salutejs/sdds-icons/16/CloseOutline';

const Notify = createContext(null);

export function CabinetNotifyScope({ children }) {
  const { addNotification, closeNotification } = useNotifications();
  const active = useRef([]);
  const notify = useCallback(
    (text, { view = 'positive' } = {}) => {
      if (!text || active.current.at(-1)?.text === text) return;
      if (active.current.length === 3) closeNotification(active.current.shift().id, 0);
      const forget = () => {
        active.current = active.current.filter((item) => item.id !== id);
      };
      const negative = view === 'negative';
      const id = addNotification(
        {
          children: text,
          view,
          size: 'xs',
          role: negative ? 'alert' : 'status',
          'aria-live': negative ? 'assertive' : 'polite',
          'aria-label': 'Уведомление',
          maxWidth: 'calc(100vw - 32px)',
          showCloseIcon: true,
          customCloseIcon: (
            <span role="img" aria-label="Закрыть уведомление">
              <CloseOutline aria-hidden="true" />
            </span>
          ),
          onCloseButtonClick: () => {
            forget();
            closeNotification(id);
          },
          onTimeoutClose: forget,
        },
        negative ? null : 5000,
      );
      active.current.push({ id, text });
    },
    [addNotification, closeNotification],
  );
  return <Notify.Provider value={notify}>{children}</Notify.Provider>;
}

export const useCabinetNotify = () => useContext(Notify);
