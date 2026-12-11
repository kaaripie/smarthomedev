/**
 * Блокировщик ухода с несохранённым черновиком / неопубликованной правкой размещения.
 * Один на оболочку: экран регистрирует функцию → текст или null; оболочка вызывает
 * confirmLeave() перед навигацией, сменой аккаунта, роли или объекта.
 * Тексты (прототип v8.12):
 *  - «В черновике есть несохранённые изменения. Покинуть редактор без сохранения?»
 *  - «Правка размещения не опубликована. Выйти без сохранения?»
 */
export function createLeaveGuard() {
  let current: (() => string | null) | null = null;
  return Object.freeze({
    /** fn → текст или null; возвращает функцию снятия регистрации. */
    register(fn: () => string | null) {
      current = fn;
      return () => {
        if (current === fn) current = null;
      };
    },
    /** Текст подтверждения или null, если уходить можно без вопроса. */
    message() {
      return current?.() || null;
    },
    /**
     * true — можно уходить (нет изменений или пользователь подтвердил).
     * ask — window.confirm или модалка оболочки
     */
    confirmLeave(ask = (text: string) => globalThis.confirm?.(text) ?? true) {
      const text = current?.() || null;
      return !text || Boolean(ask(text));
    },
  });
}
