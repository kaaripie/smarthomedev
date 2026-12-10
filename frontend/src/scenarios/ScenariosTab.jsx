// Вкладка «Сценарии · N» редактора шаблона (scenarios(t, edit) эталона v8.12).
// Слот TemplateEditorPage.renderTab: ctx = { draft, readOnly, onChange(nextDraft), nextId(prefix) }.
// Все изменения уходят одним путём — onChange(новый draft); сохранение черновика — у template_editor.
import { CabinetDisclosure } from '../CabinetData.jsx';
import React, { useState } from 'react';
import { BodyS, Button, H4, H5 } from '@salutejs/sdds-serv';
import { EditorModal } from '../template_editor/EditorDialogs.jsx';
import { scenarioEditor as E, scenarioModel as M } from './v8_12.mjs';
import { EDITOR_TEXT, LIST_TEXT, TRANSFER_STUB } from './texts.mjs';
import { ModeBadge } from './ModeBadge.jsx';
import { ScenarioEditorDialog } from './ScenarioEditorDialog.jsx';
import { useLocalToast } from './useLocalToast.mjs';
import './scenarios.css';

function DeviceRef({ label }) {
  return (
    <span className="sc-device">
      <span className="sc-dev-name">{label.name}</span>
      {label.room ? (
        <>
          <span className="sc-dev-dot">·</span>
          <span className="sc-dev-room">{label.room}</span>
        </>
      ) : null}
    </span>
  );
}

const Sep = () => <span className="sc-sep">·</span>;

/** Рецепт сценария в списке (scenarioRecipeHTML). */
export function ScenarioRecipe({ t, scenario }) {
  const v = M.scenarioRecipeView(t, scenario);
  return (
    <>
      {v.issuesText ? (
        <BodyS className="sc-config-error" role="note">
          {v.issuesText}
        </BodyS>
      ) : null}
      <div className="sc-recipe">
        <div>
          <strong>{EDITOR_TEXT.ifTitle}</strong>
          <div className="sc-condition-stack">
            {v.nonDevice.map((x, i) => (
              <React.Fragment key={'n' + i}>
                {i ? <div className="sc-or">{EDITOR_TEXT.or}</div> : null}
                <div className="sc-view-phrase">
                  <span className="sc-phrase-label">{x.label}</span> {x.value}
                </div>
              </React.Fragment>
            ))}
            {v.orBetweenBlocks ? <div className="sc-or">{EDITOR_TEXT.or}</div> : null}
            {v.groups.map((g, k) => (
              <React.Fragment key={'g' + k}>
                {k ? <div className="sc-link-view">{EDITOR_TEXT.or}</div> : null}
                <div className={g.length > 1 ? 'sc-and-group' : 'sc-single-group'}>
                  {g.map((x, j) => (
                    <React.Fragment key={j}>
                      {j ? <div className="sc-link-view">{EDITOR_TEXT.and}</div> : null}
                      <div className="sc-view-condition">
                        <DeviceRef label={x.device} />
                        <Sep />
                        <span className="sc-event-detail">{x.event}</span>
                      </div>
                    </React.Fragment>
                  ))}
                </div>
              </React.Fragment>
            ))}
          </div>
        </div>
        <div>
          <strong>{EDITOR_TEXT.thenTitle}</strong>
          <ol>
            {v.actions.map((a, i) => (
              <li key={i}>
                {a.target ? (
                  <>
                    <DeviceRef label={a.target} />
                    <Sep />
                  </>
                ) : null}
                <span className="sc-action-detail">{a.detail}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </>
  );
}

function TransferStub({ direction, onClose }) {
  const text = TRANSFER_STUB[direction];
  return (
    <EditorModal
      id="scenario-transfer"
      title={text.title}
      onClose={onClose}
      footer={<Button size="s" view="secondary" text={EDITOR_TEXT.close} onClick={onClose} />}
    >
      <div className="sc-transfer-stub sc-dialog">
        <BodyS>{text.lead}</BodyS>
        {TRANSFER_STUB.paragraphs.map((p) => (
          <BodyS key={p}>{p}</BodyS>
        ))}
        <BodyS className="sc-muted">{TRANSFER_STUB.note}</BodyS>
      </div>
    </EditorModal>
  );
}

function RemovalDialog({ prompt, onConfirm, onClose }) {
  return (
    <EditorModal
      id="scenario-remove"
      title={prompt.title}
      onClose={onClose}
      footer={
        <>
          <Button size="s" view="secondary" text={EDITOR_TEXT.close} onClick={onClose} />
          {prompt.kind === 'confirm' ? (
            <Button size="s" view="critical" text={prompt.confirmLabel} onClick={onConfirm} />
          ) : null}
        </>
      }
    >
      <div className="sc-dialog">
        <BodyS>{prompt.text}</BodyS>
      </div>
    </EditorModal>
  );
}

/**
 * @param {{ draft: object, readOnly: boolean, onChange: (next: object) => void,
 *           nextId: (prefix: string) => string, toast?: (text: string) => void, onToast?: (text: string) => void }} props
 */
export function ScenariosTab({ draft: t, readOnly, onChange, nextId, toast: ctxToast, onToast }) {
  const { toast, message } = useLocalToast(ctxToast || onToast);
  const [dialog, setDialog] = useState(null);
  const edit = !readOnly;
  const examples = edit ? M.scenarioExampleLibrary(t) : [];
  const close = () => setDialog(null);

  const openEditor = (options) => {
    const r = E.openBuffer(t, options);
    if (r.error) return toast(r.error);
    setDialog({ kind: 'editor', opened: r });
  };
  const openReadonly = (index) => {
    if (!t.scenarios?.[index]) return;
    setDialog({
      kind: 'readonly',
      opened: { buffer: M.normalizeScenarioData(t.scenarios[index], t), index, title: '' },
    });
  };
  const askRemove = (index) => {
    const prompt = E.removalPrompt(t, index);
    if (prompt) setDialog({ kind: 'remove', prompt, index });
  };
  const confirmRemove = () => {
    const r = E.removeScenario(t, dialog.index);
    if (r.scenarios) {
      onChange({ ...t, scenarios: r.scenarios });
      close();
    } else if (r.prompt) setDialog({ ...dialog, prompt: r.prompt });
    else close();
  };

  const list = t.scenarios || [];
  return (
    <div className="sc-list te-card" data-area="scenarios">
      <div className="sc-head">
        <H4>{LIST_TEXT.title(list.length)}</H4>
        <div className="sc-actions">
          {edit ? (
            <Button
              size="s"
              view="secondary"
              text={LIST_TEXT.import}
              onClick={() => setDialog({ kind: 'transfer', direction: 'import' })}
            />
          ) : null}
          <Button
            size="s"
            view="secondary"
            text={LIST_TEXT.export}
            onClick={() => setDialog({ kind: 'transfer', direction: 'export' })}
          />
          {edit ? (
            <Button size="s" view="secondary" text={LIST_TEXT.add} onClick={() => openEditor({})} />
          ) : null}
        </div>
      </div>
      {edit && examples.length ? (
        <CabinetDisclosure className="sc-example-library" title={<>{LIST_TEXT.library}</>}>
          <div className="sc-example-buttons">
            {examples.map((x, i) => (
              <Button
                key={i}
                size="s"
                view="secondary"
                text={x.name}
                onClick={() => openEditor({ example: i })}
              />
            ))}
          </div>
        </CabinetDisclosure>
      ) : null}
      {list.length ? (
        list.map((raw, i) => {
          const sc = M.normalizeScenarioData(raw, t);
          return (
            <section className="sc-summary" key={sc.id || 'i' + i} data-scenario={sc.id}>
              <div className="sc-head">
                <div className="sc-name-line">
                  <H5>{sc.name}</H5>
                  <ModeBadge mode={sc.mode} />
                </div>
                <div className="sc-actions">
                  {edit ? (
                    <>
                      <Button
                        size="s"
                        view="secondary"
                        text={LIST_TEXT.edit}
                        onClick={() => openEditor({ index: i })}
                      />
                      <Button
                        size="s"
                        view="critical"
                        text={LIST_TEXT.remove}
                        onClick={() => askRemove(i)}
                      />
                    </>
                  ) : (
                    <Button
                      size="s"
                      view="secondary"
                      text={LIST_TEXT.open}
                      onClick={() => openReadonly(i)}
                    />
                  )}
                </div>
              </div>
              <ScenarioRecipe t={t} scenario={sc} />
            </section>
          );
        })
      ) : (
        <BodyS className="sc-muted">{LIST_TEXT.empty}</BodyS>
      )}
      {dialog?.kind === 'editor' || dialog?.kind === 'readonly' ? (
        <ScenarioEditorDialog
          draft={t}
          opened={dialog.opened}
          readOnly={dialog.kind === 'readonly' || readOnly}
          nextId={nextId}
          onClose={close}
          onCommit={(scenarios) => {
            onChange({ ...t, scenarios });
            close();
          }}
        />
      ) : null}
      {dialog?.kind === 'transfer' ? (
        <TransferStub direction={dialog.direction} onClose={close} />
      ) : null}
      {dialog?.kind === 'remove' ? (
        <RemovalDialog prompt={dialog.prompt} onConfirm={confirmRemove} onClose={close} />
      ) : null}
      {message ? (
        <div className="sc-toast" role="status">
          {message}
        </div>
      ) : null}
    </div>
  );
}
