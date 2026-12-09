import React from 'react';
import { BodyS, H5 } from '@salutejs/sdds-serv';
import { CabinetTable } from '../CabinetData.jsx';
import { REPORT_TEXTS } from './report.mjs';

/** proto `reportHTML`: «Изменения и категории работ» – таблица или текст об отсутствии изменений. */
export function VersionReport({ rows }) {
  return (
    <div className="templates-report">
      <H5 as="h3">{REPORT_TEXTS.title}</H5>
      {rows.length ? (
        <CabinetTable
          label={REPORT_TEXTS.title}
          data={rows}
          columns={['label', 'type', 'categories'].map((id, i) => ({
            id,
            label: REPORT_TEXTS.columns[i],
          }))}
        />
      ) : (
        <BodyS as="p">{REPORT_TEXTS.empty}</BodyS>
      )}
    </div>
  );
}
