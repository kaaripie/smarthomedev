import React, { useCallback, useId } from 'react';
import { Accordion, AccordionItem, Table } from '@salutejs/sdds-serv';
import './cabinet-data.css';

export function CabinetTable({ label, className = '', ...props }) {
  const nameTable = useCallback(
    (root) => {
      if (root && label) root.querySelector('table')?.setAttribute('aria-label', label);
    },
    [label],
  );
  return (
    <Table
      {...props}
      ref={nameTable}
      className={`cabinet-data-table ${className}`}
      size="s"
      borderVariant="rows"
    />
  );
}

export function CabinetDisclosure({ title, initiallyOpen = false, className, children }) {
  const id = useId();
  return (
    <Accordion size="s" className={className} defaultActiveEventKey={initiallyOpen ? [id] : []}>
      <AccordionItem eventKey={id} title={title}>
        {children}
      </AccordionItem>
    </Accordion>
  );
}
