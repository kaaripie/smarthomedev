import React, { useEffect, useRef, useState } from 'react';
import { DatePickerRange } from '@salutejs/sdds-serv';
import { isShipmentDate } from '../shipments_service/shipment-rules.ts';

const toView = (iso) => iso.split('-').reverse().join('.');
const toIso = (view) => view.split('.').reverse().join('-');
/** Поля диапазона SDDS не принимают aria-label: имя задаём самим полям ввода. */
const NAMES = ['Дата перевода с', 'Дата перевода по'];

/** Диапазон «Дата перевода»: одно поле SDDS DatePickerRange с двумя датами без внешней подписи. */
export function WorkDateRange({ from, to, onChange }) {
  const root = useRef(null);
  const [draft, setDraft] = useState([null, null]);
  useEffect(() => setDraft([null, null]), [from, to]);
  useEffect(() => {
    root.current
      ?.querySelectorAll('input')
      .forEach((input, i) => NAMES[i] && input.setAttribute('aria-label', NAMES[i]));
  });
  const values = [from, to];
  const invalid = (i) => Boolean(draft[i] && !isShipmentDate(toIso(draft[i])));
  const handler =
    (i) =>
    (event, formatted = '') => {
      const raw = event?.type === 'change' ? event.target.value : formatted;
      const iso = toIso(raw);
      setDraft((d) => (i ? [d[0], raw] : [raw, d[1]]));
      if ((!raw || isShipmentDate(iso)) && values[i] !== iso) onChange(i ? 'to' : 'from', iso);
    };
  return (
    <div ref={root} role="group" aria-label="Дата перевода" className="work-date-range">
      <DatePickerRange
        size="s"
        stretched
        format="DD.MM.YYYY"
        lang="ru"
        preserveInvalidOnBlur
        dividerVariant="dash"
        firstPlaceholder="Перевод с"
        secondPlaceholder="Перевод по"
        value={[draft[0] ?? toView(from), draft[1] ?? toView(to)]}
        firstValueError={invalid(0)}
        secondValueError={invalid(1)}
        onChangeFirstValue={handler(0)}
        onChangeSecondValue={handler(1)}
      />
    </div>
  );
}
