import React, { useEffect, useState } from 'react';
import { BodyS, Checkbox } from '@salutejs/sdds-serv';
import { notifyFailure } from '../notice-channel.ts';
import { apartmentMeta } from '../registry/apartment-params.ts';
import { ASSIGN_TEMPLATE_TEXTS, apartmentsWithoutTemplate } from './assignment.ts';
import { TemplatesDialog } from './TemplatesPage.jsx';

/**
 * «Назначить квартирам» из редактора опубликованной версии. Кандидаты – квартиры объекта без
 * шаблона из реестра (getRegistry); доступность каждой проверяет сервер тем же предпросмотром,
 * что и массовое назначение реестра (previewAssignment kind 'template'), подтверждение – assign.
 */
export function AssignApartmentsDialog({ api, identity, templateId, onClose, onDone }) {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const registry = await api.getRegistry(identity);
      const template = (registry.templates || []).find((t) => t.id === templateId && !t.archived);
      if (!template) throw new Error('Версию больше нельзя назначить. Обновите редактор.');
      const rows = apartmentsWithoutTemplate(registry.rows);
      const preview = rows.length
        ? await api.previewAssignment({ ...identity, kind: 'template', ids: rows.map((r) => r.id) })
        : { revision: registry.revision, items: [] };
      const checks = new Map(preview.items.map((item) => [item.id, item]));
      return {
        template,
        revision: preview.revision,
        rows: rows.map((row) => ({
          ...row,
          eligible: checks.get(row.id)?.eligible === true,
          reason: checks.get(row.id)?.reason || '',
        })),
      };
    })()
      .then((value) => live && setData(value))
      .catch((failure) => {
        if (!live) return;
        notifyFailure(failure.message || 'Операция не выполнена');
        onClose();
      });
    return () => {
      live = false;
    };
    // Список читается один раз при открытии: после назначения окно закрывается.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const eligible = data ? data.rows.filter((row) => row.eligible).map((row) => row.id) : [];
  const all = eligible.length > 0 && eligible.every((id) => selected.includes(id));
  // Р-133: назначается шаблон, а не версия.
  const label = data ? data.template.name : '';
  const toggle = (id, checked) =>
    setSelected((current) =>
      checked ? [...new Set([...current, id])] : current.filter((value) => value !== id),
    );

  async function confirm() {
    if (busy || !data) return;
    if (!selected.length) return notifyFailure('Выберите квартиры');
    setBusy(true);
    try {
      const result = await api.assign({
        ...identity,
        kind: 'template',
        ids: selected,
        targetId: templateId,
        expectedRevision: data.revision,
      });
      const skipped = result.skipped?.length || 0;
      onDone(
        [
          ASSIGN_TEMPLATE_TEXTS.assignedMany(result.changedIds.length, label),
          skipped ? ASSIGN_TEMPLATE_TEXTS.skipped(skipped) : '',
        ]
          .filter(Boolean)
          .join('. '),
      );
    } catch (failure) {
      notifyFailure(failure.message || 'Операция не выполнена');
    } finally {
      setBusy(false);
    }
  }

  return (
    <TemplatesDialog
      id="templates-assign-apartments"
      title="Назначить квартирам"
      confirmLabel={selected.length ? `Назначить (${selected.length})` : 'Назначить'}
      busy={busy || !data || !selected.length}
      onClose={onClose}
      onConfirm={confirm}
    >
      {!data ? (
        <BodyS role="status">Загрузка квартир…</BodyS>
      ) : (
        <>
          <BodyS as="p">
            Шаблон {label}. {ASSIGN_TEMPLATE_TEXTS.confirmMany}
          </BodyS>
          {data.rows.length ? (
            <>
              <Checkbox
                className="templates-assign-all"
                label={`Выбрать все (${eligible.length})`}
                checked={all}
                indeterminate={!all && selected.length > 0}
                disabled={!eligible.length || busy}
                onChange={() => setSelected(all ? [] : eligible)}
              />
              <ul className="templates-assign-list" aria-label="Квартиры без шаблона">
                {data.rows.map((row) => (
                  <li key={row.id} className="templates-assign-row">
                    <Checkbox
                      label={`Квартира ${row.number}`}
                      description={row.eligible ? apartmentMeta(row) : row.reason}
                      checked={selected.includes(row.id)}
                      disabled={!row.eligible || busy}
                      onChange={(event) => toggle(row.id, event.target.checked)}
                    />
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <BodyS role="status" className="templates-muted">
              {ASSIGN_TEMPLATE_TEXTS.noApartments}
            </BodyS>
          )}
        </>
      )}
    </TemplatesDialog>
  );
}
