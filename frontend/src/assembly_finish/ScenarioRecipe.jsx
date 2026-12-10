import React from 'react';
import { NegativeNotice } from '../notify.jsx';
export function ScenarioRecipe({ recipe: r }) {
  const device = (d) => (
    <span className="scenario-device">
      {d?.name}
      {d?.room ? ' (' + d.room + ')' : ''}
    </span>
  );
  return (
    <>
      {r.issuesText && <NegativeNotice text={r.issuesText} />}
      <div className="scenario-recipe">
        <div>
          <strong>ЕСЛИ</strong>
          <div className="scenario-condition-stack">
            {r.nonDevice.map((c, i) => (
              <React.Fragment key={'n' + i}>
                {i > 0 && <div className="scenario-phrase-or">ИЛИ</div>}
                <div className="scenario-view-phrase">
                  <span className="scenario-phrase-label">{c.label}</span> {c.value}
                </div>
              </React.Fragment>
            ))}
            {r.orBetweenBlocks && <div className="scenario-phrase-or">ИЛИ</div>}
            {r.groups.map((g, k) => (
              <React.Fragment key={'g' + k}>
                {k > 0 && <div className="scenario-link-view">ИЛИ</div>}
                <div className={g.length > 1 ? 'scenario-and-group' : 'scenario-single-group'}>
                  {g.map((o, j) => (
                    <React.Fragment key={j}>
                      {j > 0 && <div className="scenario-link-view">И</div>}
                      <div className="scenario-view-condition">
                        {device(o.device)} · <span>{o.event}</span>
                      </div>
                    </React.Fragment>
                  ))}
                </div>
              </React.Fragment>
            ))}
          </div>
        </div>
        <div>
          <strong>ТОГДА</strong>
          <ol>
            {r.actions.map((x, i) => (
              <li key={i}>
                {x.target ? (
                  <>
                    {device(x.target)} · <span>{x.detail}</span>
                  </>
                ) : (
                  <span>{x.detail}</span>
                )}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </>
  );
}
