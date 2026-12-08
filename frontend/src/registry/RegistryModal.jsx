import React from 'react';
import { H4, Modal } from '@salutejs/sdds-serv';
import './registry.css';

// Диалог в форме modal() v8.12: заголовок, тело, футер «Закрыть» + основное действие.
export function RegistryModal({ id, title, children, footer, onClose, wide = false }) {
  return (
    <Modal id={id} opened withBlur closeOnEsc closeOnOverlayClick={false} onClose={onClose}>
      <section
        className={`registry-modal${wide ? ' registry-modal-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
      >
        <H4 id={`${id}-title`} role="heading" aria-level={2}>
          {title}
        </H4>
        <div className="registry-modal-body">{children}</div>
        <div className="registry-modal-footer">{footer}</div>
      </section>
    </Modal>
  );
}
