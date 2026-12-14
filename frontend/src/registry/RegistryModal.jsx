import React from 'react';
import { CabinetModal } from '../ui/CabinetModal.jsx';
import './registry.css';

// Диалог в форме modal() v8.12: заголовок, тело, футер «Закрыть» + основное действие.
// Поверхность и отступы – общие (CabinetModal), здесь только ширина и раскладка.
export function RegistryModal({ id, title, children, footer, onClose, wide = false }) {
  return (
    <CabinetModal
      id={id}
      title={title}
      footer={footer}
      onClose={onClose}
      className={`registry-modal${wide ? ' registry-modal-wide' : ''}`}
      bodyClassName="registry-modal-body"
      footerClassName="registry-modal-footer"
    >
      {children}
    </CabinetModal>
  );
}
