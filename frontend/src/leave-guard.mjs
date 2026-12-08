// Единый вопрос о несохранённых изменениях для всех переходов кабинета (меню, «назад», адрес).
// Экран с черновиком регистрирует функцию, возвращающую текст вопроса или null.
let current = null;

export function setLeaveGuard(guard) {
  current = guard;
  return () => {
    if (current === guard) current = null;
  };
}

/** true – уходить можно (вопроса нет или пользователь согласился). */
export function leaveConfirmed(confirm = (text) => window.confirm(text)) {
  const text = current?.();
  return !text || confirm(text);
}

/**
 * Для действий, которые сами перемонтируют экран (смена аккаунта, сброс демо): спросить один раз
 * и снять вопрос, чтобы следующий переход его не повторил. Экран с черновиком всё равно уходит.
 */
export function releaseIfConfirmed(confirm) {
  if (!leaveConfirmed(confirm)) return false;
  current = null;
  return true;
}
