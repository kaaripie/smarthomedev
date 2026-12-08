import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './registry.css';

// Тост v8.12: правый нижний угол, 5 секунд, поверх модальных окон.
export function useToast(timeout = 5000) {
  const [text, setText] = useState('');
  const timer = useRef(null);
  const show = useCallback(
    (message) => {
      setText(message);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setText(''), timeout);
    },
    [timeout],
  );
  useEffect(() => () => clearTimeout(timer.current), []);
  return [text, show];
}

export function RegistryToast({ text }) {
  const node = (
    <div role="status" aria-live="polite" className="registry-toast" hidden={!text}>
      {text}
    </div>
  );
  return typeof document === 'undefined' ? node : createPortal(node, document.body);
}
