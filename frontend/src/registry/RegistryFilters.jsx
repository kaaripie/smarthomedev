import React from 'react';
import { Button, TextField } from '@salutejs/sdds-serv';
import SearchOutline from '@salutejs/sdds-icons/16/SearchOutline';
import { RegistrySelect } from './RegistrySelect.jsx';

/**
 * Строка фильтров реестра квартир – одна для всех ролей (Р-119): поиск, компактные SDDS Select,
 * переключатели и «Сбросить фильтры». Набор фильтров роли приходит данными (selects, toggles),
 * разметка от роли не зависит. На 1440 – одна строка, на узких экранах – перенос.
 *
 * selects: [{ id, label, value, options, onChange }] – label служит aria-label и подсказкой;
 * toggles: [{ id, text, pressed, onClick }] – кнопки с aria-pressed («Только мои»).
 */
export function RegistryFilters({ query, onQuery, selects, toggles = [], onReset }) {
  return (
    <section aria-label="Фильтры" className="filter-card">
      <div className="filters">
        <div className="registry-query">
          <TextField
            aria-label="Поиск квартир"
            size="s"
            contentLeft={<SearchOutline aria-hidden="true" />}
            value={query}
            placeholder="Квартира, шаблон, исполнитель"
            onChange={(e) => onQuery(e.target.value)}
          />
        </div>
        {selects.map((filter) => (
          <RegistrySelect
            key={filter.id}
            label={filter.label}
            className="filter-select"
            compact
            value={filter.value}
            options={filter.options}
            onChange={filter.onChange}
          />
        ))}
        {toggles.map((toggle) => (
          <Button
            key={toggle.id}
            view="secondary"
            size="s"
            text={toggle.text}
            aria-pressed={toggle.pressed}
            onClick={toggle.onClick}
          />
        ))}
        <Button view="secondary" size="s" text="Сбросить фильтры" onClick={onReset} />
      </div>
    </section>
  );
}
