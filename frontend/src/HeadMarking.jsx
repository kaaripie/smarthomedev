import React, { useRef, useState } from 'react';
import { BodyS, Checkbox } from '@salutejs/sdds-serv';
import { HeadLabelPrint } from './HeadLabelPrint.jsx';
import { Stamp } from './assembly_finish/ui-common.jsx';

export function HeadMarking({ apartment, model, actorId, role, code, view }) {
  const [marks, setMarks] = useState({ printed: false, deviceLabel: false, slotLabel: false });
  const submitting = useRef(false);
  const disabled =
    model.busy || !model.positionPolicy.allowedActions.includes('confirmHeadMarking');
  async function toggle(kind) {
    if (disabled || submitting.current || (kind !== 'printed' && !marks.printed)) return;
    const next = { ...marks, [kind]: !marks[kind] };
    if (!next.printed) {
      next.deviceLabel = false;
      next.slotLabel = false;
    }
    setMarks(next);
    if (!next.printed || !next.deviceLabel || !next.slotLabel) return;
    submitting.current = true;
    try {
      // Три явных физических подтверждения; печать сама по себе ничего не засчитывает.
      const saved = await model.confirmHeadMarking({
        role,
        actorId,
        rowId: apartment.id,
        code,
        expectedRevision: model.registry.revision,
        expectedBinding: view.token,
        ...next,
      });
      if (!saved) setMarks({ ...next, [kind]: false });
    } finally {
      submitting.current = false;
    }
  }
  return (
    <section className="installer-marking" aria-label={`Маркировка ${code}`}>
      <div>
        <h4>3. Маркировка</h4>
        <small>
          {view.reason || 'Напечатайте наклейки и наклейте их на устройство и слот коробки.'}
        </small>
        {view.marked && apartment.headMarkings?.[code] && (
          <Stamp
            registry={model.registry}
            item={{ by: apartment.headMarkings[code].actorId, at: apartment.headMarkings[code].at }}
          />
        )}
      </div>
      <div className="installer-mark-actions">
        <HeadLabelPrint {...{ apartment, model, actorId, code, view }} />
        {[
          ['printed', 'Напечатаны'],
          ['deviceLabel', 'Наклеена на устройство'],
          ['slotLabel', 'Наклеена на слот'],
        ].map(([key, label]) => (
          <Checkbox
            key={key}
            label={label}
            checked={view.marked || marks[key]}
            disabled={disabled || (key !== 'printed' && !marks.printed)}
            onChange={() => toggle(key)}
          />
        ))}
      </div>
      {view.marked && <BodyS>Маркировка текущего экземпляра подтверждена.</BodyS>}
    </section>
  );
}
