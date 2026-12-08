import React from 'react';
import { BodyS, Button } from '@salutejs/sdds-serv';

const when = (at) => new Date(at).toLocaleString('ru-RU');

/** proto `layoutNoticeHTML(a)`: пометки размещения из DTO квартиры (rows[].layoutNotices). */
export function LayoutNotices({ notices = [], busy, onDismiss }) {
  if (!notices.length) return null;
  return notices.map((notice) =>
    notice.kind === 'updated' ? (
      <section key="updated" className="layout-notice warn" role="status">
        <BodyS>
          <b>{notice.title}</b> · {when(notice.at)}
        </BodyS>
        <ul>
          {(notice.summary || []).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <BodyS className="muted">{notice.text}</BodyS>
        {onDismiss && (
          <div className="actions">
            <Button
              size="s"
              view="secondary"
              text={notice.action}
              disabled={busy}
              onClick={() => onDismiss(notice.rowId)}
            />
          </div>
        )}
      </section>
    ) : (
      <section key="pending" className="layout-notice">
        <BodyS>
          <b>{notice.title}</b>
          {notice.text}
        </BodyS>
      </section>
    ),
  );
}
