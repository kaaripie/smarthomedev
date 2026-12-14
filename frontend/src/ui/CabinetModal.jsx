import React from 'react';
import { H4, Modal } from '@salutejs/sdds-serv';
import { ErrorBoundary } from './ErrorBoundary.jsx';
import './cabinet-modal.css';

/**
 * Рамка модалки кабинета поверх SDDS Modal: непрозрачная поверхность --surface-solid-card,
 * одинаковые отступы, радиус и тень. Ошибка рендера содержимого остаётся внутри окна
 * (ErrorBoundary scope="dialog" с кнопкой закрытия), кабинет не падает.
 * className – только ширина и раскладка конкретного окна, без фона и отступов.
 * as="form" + onSubmit – окно-форма (Enter отправляет основное действие).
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
  return (
    <Modal id={id} opened withBlur closeOnEsc closeOnOverlayClick={false} onClose={onClose}>
      <Tag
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
