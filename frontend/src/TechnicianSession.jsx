import React from 'react';
import { BodyS } from '@salutejs/sdds-serv';
import { demoBuild } from './build-mode.mjs';
import { DemoTechnicianSession } from './demo/DemoTechnicianSession.jsx';

export function TechnicianSession({ model, children, ...props }) {
  if (!model.registry.technician?.work) return null;
  if (demoBuild && model.isDemo && props.role === 'tech') {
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
  const session = model.registry?.session;
  if (!session?.actorId) return <BodyS>Требуется сессия наладчика.</BodyS>;
  return (
    <>
      <BodyS>Наладчик: {session.displayName}</BodyS>
      {children(session.actorId)}
    </>
  );
}
