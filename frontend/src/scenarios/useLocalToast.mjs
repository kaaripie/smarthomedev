import { useEffect, useState } from 'react';

/**
 * Тост вкладки: ctx.toast из TemplateEditorPage (общий тост сеанса).
 * Локальное сообщение на 4 с — только для автономного использования вкладки без ctx.
 */
export function useLocalToast(onToast) {
  const [message, setMessage] = useState(null);
  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(timer);
  }, [message]);
  const toast = (text) => (onToast ? onToast(text) : setMessage({ text, id: Date.now() }));
  return { toast, message: message?.text || '' };
}
