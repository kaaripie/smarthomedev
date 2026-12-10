import React from 'react';
import { Button } from '@salutejs/sdds-serv';
import { REPORT_TITLE, buildApartmentReport, reportBytes } from './report.mjs';
import { downloadBytes } from './download.mjs';
import './registry.css';

// Кнопка «Сохранить отчёт» в шапке реестра. rows — все строки, полученные из API ЛК
// (не отфильтрованные вкладкой/фильтрами/выбором). onSaved(message) показывает тост.
export function ApartmentReportButton({
  rows,
  object,
  userName,
  stages,
  templates,
  workers,
  disabled,
  onSaved,
  onError,
  save = downloadBytes,
}) {
  function handle() {
    try {
      const report = buildApartmentReport({ rows, object, userName, stages, templates, workers });
      save(report.filename, reportBytes(report));
      onSaved?.(report.message, report);
    } catch (error) {
      onError?.(error.message || 'Не удалось сохранить отчёт');
    }
  }
  return (
    <Button
      view="secondary"
      size="s"
      text="Сохранить отчёт"
      title={REPORT_TITLE}
      disabled={disabled || !object?.id}
      onClick={handle}
    />
  );
}
