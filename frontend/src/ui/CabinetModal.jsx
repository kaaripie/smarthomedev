import React, { useEffect, useRef } from 'react';
import { H4, Modal } from '@salutejs/sdds-serv';
import { ErrorBoundary } from './ErrorBoundary.jsx';
import './cabinet-modal.css';

const TEXT_FIELD =
  'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly])';
const LIST_FIELD = '[role="combobox"]:not([disabled]):not([aria-disabled="true"])';

/**
 * Первое поле окна получает фокус после открытия: текстовое, иначе список. SDDS Modal сам переводит
 * фокус на контейнер после монтирования, поэтому попытка повторяется; если пользователь
 * уже стоит в поле окна, фокус не трогается.
 */
function useInitialFocus(ref) {
  useEffect(() => {
    const focus = () => {
      const root = ref.current;
      if (!root) return;
      const active = document.activeElement;
      if (active && root.contains(active) && active.matches(TEXT_FIELD + ', ' + LIST_FIELD)) return;
      const target = root.querySelector(TEXT_FIELD) || root.querySelector(LIST_FIELD);
      target?.focus({ preventScroll: true });
    };
    const frame = requestAnimationFrame(focus);
    const timer = setTimeout(focus, 80);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [ref]);
}

/**
 * Рамка модалки кабинета поверх SDDS Modal: непрозрачная поверхность --surface-solid-card,
 * одинаковые отступы, радиус и тень. Ошибка рендера содержимого остаётся внутри окна
 * (ErrorBoundary scope="dialog" с кнопкой закрытия), кабинет не падает.
 * className – только ширина и раскладка конкретного окна, без фона и отступов.
 * as="form" + onSubmit – окно-форма (Enter отправляет основное действие).
 * После открытия курсор стоит в первом поле ввода окна.
 */
export function CabinetModalFrame({
  id,
  onClose,
  className = '',
  as = 'section',
  onSubmit,
  children,
}) {
  const Tag = as;
  const ref = useRef(null);
  useInitialFocus(ref);
  return (
    <Modal id={id} opened withBlur closeOnEsc closeOnOverlayClick={false} onClose={onClose}>
      <Tag
        ref={ref}
        className={('cab-modal ' + className).trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id + '-title'}
        onSubmit={onSubmit}
      >
        <ErrorBoundary scope="dialog" onReset={onClose}>
          {children}
        </ErrorBoundary>
      </Tag>
    </Modal>
  );
}

/** Модалка кабинета: заголовок, тело, футер; классы тела и футера – от конкретного окна. */
export function CabinetModal({
  title,
  children,
  footer,
  bodyClassName = '',
  footerClassName = '',
  ...frame
}) {
  return (
    <CabinetModalFrame {...frame}>
      <H4 id={frame.id + '-title'} role="heading" aria-level={2}>
        {title}
      </H4>
      <div className={bodyClassName}>{children}</div>
      {footer ? <div className={footerClassName}>{footer}</div> : null}
    </CabinetModalFrame>
  );
}
