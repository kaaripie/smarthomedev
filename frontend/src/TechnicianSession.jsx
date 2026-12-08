import React from 'react';
import { BodyS } from '@salutejs/sdds-serv';
import { demoBuild } from './build-mode.mjs';
import { DemoTechnicianSession } from './demo/DemoTechnicianSession.jsx';

export function TechnicianSession({ model, children, ...props }) {
  if (demoBuild && model.isDemo) {
    return (
      <DemoTechnicianSession
        {...props}
        actorId={model.registry.session.actorId}
        switchActor={model.switchDemoActor}
      >
        {children}
      </DemoTechnicianSession>
    );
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
