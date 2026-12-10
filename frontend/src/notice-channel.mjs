// Уведомления от транспорта могут появиться до подключения компонента SDDS.
let listener;
const pending = [];
export function publishNotice(text, options) {
  if (listener) listener(text, options);
  else pending.push([text, options]);
}
export function listenNotices(notify) {
  listener = notify;
  for (const args of pending.splice(0)) notify(...args);
  return () => {
    if (listener === notify) listener = undefined;
  };
}
export function notifyFailure(text) {
  if (text) publishNotice(text, { view: 'negative' });
}
