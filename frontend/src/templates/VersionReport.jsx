import React from 'react';
import { BodyS, H5 } from '@salutejs/sdds-serv';
import { REPORT_TEXTS } from './report.mjs';

/** proto `reportHTML`: «Изменения и категории работ» – таблица или текст об отсутствии изменений. */
export function VersionReport({ rows }) {
  return (
    <div className="templates-report">
      <H5 as="h3">{REPORT_TEXTS.title}</H5>
      {rows.length ? (
        <div className="templates-report-scroll">
          <table>
            <thead>
              <tr>
                {REPORT_TEXTS.columns.map((name) => (
                  <th key={name} scope="col">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  <td>{row.label}</td>
                  <td>{row.type}</td>
                  <td>{row.categories}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <BodyS as="p">{REPORT_TEXTS.empty}</BodyS>
      )}
    </div>
  );
}
