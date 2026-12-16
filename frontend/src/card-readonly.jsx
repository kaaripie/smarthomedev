import React, { createContext, useContext } from 'react';
import { Button } from '@salutejs/sdds-serv';

/**
 * Р-05: карточка наладки всегда полная; различие только в том, редактируется она или нет.
 * В карточке без права записи (снимок готовности, чужая квартира, роль без команд) кнопки
 * действий не выводятся – отметки, исполнители и время остаются.
 */
export const CardReadOnly = createContext(false);

export const useCardReadOnly = () => useContext(CardReadOnly);

/** Кнопка действия карточки: в карточке только для чтения не выводится. */
export function CardButton(props) {
  return useContext(CardReadOnly) ? null : <Button {...props} />;
}
