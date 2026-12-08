import React from 'react';
import { BodyS } from '@salutejs/sdds-serv';
import { DemoTechnicianSession } from './demo/DemoTechnicianSession.jsx';

export function TechnicianSession({ model, children, ...props }) {
  if (model.isDemo) {
    return <DemoTechnicianSession {...props}>{children}</DemoTechnicianSession>;
  }
  if (props.role !== 'tech') return null;
  const session = model.registry?.session;
  if (!session?.actorId) return <BodyS>Требуется сессия наладчика.</BodyS>;
  return (
    <>
      <BodyS>Наладчик: {session.displayName}</BodyS>
      {children(session.actorId)}
    </>
  );
}
