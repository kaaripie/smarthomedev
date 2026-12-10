// Вкладка «Проверки» редактора шаблона (checksEditor эталона v8.12).
// Слот TemplateEditorPage.renderTab; изменения — одним путём onChange(новый draft).
// Удаление проверки — сразу, без подтверждения (эталон, решение /root).
import { CabinetDisclosure } from '../CabinetData.jsx';
import React, { useState } from 'react';
import { Badge, BodyS, Button, H4, H5, TextArea, TextField } from '@salutejs/sdds-serv';
import { EditorModal } from '../template_editor/EditorDialogs.jsx';
import { Pick } from '../template_editor/Pick.jsx';
import { scenarioModel as M } from './v8_12.mjs';
import {
  automaticChecksHint,
  engineerCheckForm,
  engineerChecks,
  removeEngineerCheck,
  saveEngineerCheck,
} from './checks.mjs';
import { CHECKS_TEXT, EDITOR_TEXT, OPTIONS, engineerCheckBadge } from './texts.mjs';
import { useLocalToast } from './useLocalToast.mjs';
import './scenarios.css';

function AutoChecksHint({ t }) {
  const h = automaticChecksHint(M, t);
  return (
    <CabinetDisclosure className="sc-auto-hint" initiallyOpen title={<>{h.summary}</>}>
      <BodyS className="sc-muted">{h.lead}</BodyS>
      <ul>
        {h.items.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      {h.scenarios.length ? (
        <>
          <BodyS>{h.scenariosTitle}</BodyS>
          <ul>
            {h.scenarios.map((x, i) => (
              <li key={x.id || i}>{x.line}</li>
            ))}
          </ul>
        </>
      ) : (
        <BodyS className="sc-muted">{h.noScenarios}</BodyS>
      )}
      <BodyS className="sc-muted">{h.previousSteps}</BodyS>
      <BodyS className="sc-muted">{h.noLocal}</BodyS>
    </CabinetDisclosure>
  );
}

function CheckDialog({ t, index, nextId, onToast, onSave, onClose }) {
  const form = engineerCheckForm(t, index);
  const [values, setValues] = useState(form.values);
  const set = (patch) => setValues((v) => ({ ...v, ...patch }));
  const save = () => {
    const r = saveEngineerCheck(t, index, values, nextId);
    if (r.error) return onToast(r.error);
    onSave(r.patch);
  };
  return (
    <EditorModal
      id="engineer-check"
      title={form.title}
      onClose={onClose}
      footer={
        <>
          <Button size="s" view="secondary" text={EDITOR_TEXT.close} onClick={onClose} />
          <Button size="s" view="accent" text={CHECKS_TEXT.save} onClick={save} />
        </>
      }
    >
      <div className="te-field sc-dialog">
        <TextField
          id="engCheckTitle"
          label={CHECKS_TEXT.fieldTitle}
          labelPlacement="outer"
          aria-label={CHECKS_TEXT.fieldTitle}
          maxLength={160}
          value={values.title}
          onChange={(e) => set({ title: e.target.value })}
        />
      </div>
      <div className="te-field">
        <TextArea
          id="engCheckText"
          label={CHECKS_TEXT.fieldText}
          labelPlacement="outer"
          aria-label={CHECKS_TEXT.fieldText}
          rows={8}
          maxLength={10000}
          value={values.text}
          helperText={CHECKS_TEXT.fieldTextHint}
          onChange={(e) => set({ text: e.target.value })}
        />
      </div>
      <Pick
        id="engCheckMode"
        label={CHECKS_TEXT.fieldMode}
        value={values.mode}
        items={OPTIONS.engineerCheckMode.map(([value, label]) => ({ value, label }))}
        onChange={(mode) => set({ mode })}
      />
    </EditorModal>
  );
}

/**
 * @param {{ draft: object, readOnly: boolean, onChange: (next: object) => void,
 *           nextId: (prefix: string) => string, toast?: (text: string) => void, onToast?: (text: string) => void }} props
 */
export function ChecksTab({ draft: t, readOnly, onChange, nextId, toast: ctxToast, onToast }) {
  const { toast, message } = useLocalToast(ctxToast || onToast);
  const [dialog, setDialog] = useState(null);
  const checks = engineerChecks(t);
  const apply = (patch) => onChange({ ...t, ...patch });
  return (
    <div className="sc-checks te-card" data-area="checks">
      <div className="sc-head">
        <H4>{CHECKS_TEXT.title}</H4>
        {readOnly ? null : (
          <Button
            size="s"
            view="secondary"
            text={CHECKS_TEXT.add}
            onClick={() => setDialog({ index: -1 })}
          />
        )}
      </div>
      <BodyS className="sc-muted">{CHECKS_TEXT.intro}</BodyS>
      <AutoChecksHint t={t} />
      {checks.length ? (
        checks.map((x, i) => {
          const badge = engineerCheckBadge(x.mode);
          return (
            <article className="sc-check-card" key={x.id || x.key || i} data-check={x.id || x.key}>
              <div className="sc-head">
                <H5>{x.title}</H5>
                <Badge
                  text={badge.label}
                  view={badge.tone === 'blue' ? 'accent' : 'default'}
                  size="s"
                />
              </div>
              <BodyS className="sc-instruction">{x.text}</BodyS>
              {readOnly ? null : (
                <div className="sc-actions">
                  <Button
                    size="s"
                    view="secondary"
                    text={CHECKS_TEXT.edit}
                    onClick={() => setDialog({ index: i })}
                  />
                  <Button
                    size="s"
                    view="critical"
                    text={CHECKS_TEXT.remove}
                    onClick={() => apply(removeEngineerCheck(t, i).patch)}
                  />
                </div>
              )}
            </article>
          );
        })
      ) : (
        <BodyS className="sc-muted">{CHECKS_TEXT.empty}</BodyS>
      )}
      {dialog ? (
        <CheckDialog
          t={t}
          index={dialog.index}
          nextId={nextId}
          onToast={toast}
          onClose={() => setDialog(null)}
          onSave={(patch) => {
            apply(patch);
            setDialog(null);
          }}
        />
      ) : null}
      {message ? (
        <div className="sc-toast" role="status">
          {message}
        </div>
      ) : null}
    </div>
  );
}
