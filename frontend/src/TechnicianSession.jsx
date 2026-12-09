import { BodyS } from '@salutejs/sdds-serv';
import React from 'react';

export function TechnicianSession({ model, children }) {
  if (!model.registry.technician?.work) return null;
  const session = model.registry?.session;
  if (!session?.actorId) return <BodyS>Требуется сессия наладчика.</BodyS>;
  return children(session.actorId);
}
