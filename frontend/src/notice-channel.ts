// Уведомления от транспорта могут появиться до подключения компонента SDDS.
/** Параметры уведомления SDDS (view и т. п.); разбирает компонент notify.jsx. */
export type NoticeOptions = Record<string, unknown>;
export type NoticeListener = (text: string, options?: NoticeOptions) => void;

let listener: NoticeListener | undefined;
const pending: Array<[string, NoticeOptions | undefined]> = [];
export function publishNotice(text: string, options?: NoticeOptions) {
  if (listener) listener(text, options);
  else pending.push([text, options]);
}
export function listenNotices(notify: NoticeListener) {
  listener = notify;
  for (const args of pending.splice(0)) notify(...args);
  return () => {
    if (listener === notify) listener = undefined;
  };
}
export function notifyFailure(text: string) {
  if (text) publishNotice(text, { view: 'negative' });
}
