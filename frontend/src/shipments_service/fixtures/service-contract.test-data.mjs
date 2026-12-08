// Синтетические DTO UC-18 для тестов HTTP-контракта (только тесты; не данные эталона).
export const serviceScope = Object.freeze({
  objectId: 'object',
  apartmentId: 'row',
  requestId: 'SRV-1',
});

export const serviceRequestDto = (overrides = {}) => ({
  id: serviceScope.requestId,
  objectId: serviceScope.objectId,
  apartmentId: serviceScope.apartmentId,
  apartmentNumber: '101',
  status: 'Подтверждена',
  statusLabel: 'Подтверждена',
  origin: 'Интегратор',
  author: { id: 'author-1', name: 'Тестовый автор' },
  at: '2026-12-08T10:00:00.000Z',
  problem: 'Тестовая заявка: проверить датчик (демо).',
  place: 'Квартира',
  worker: null,
  linkedWorkId: null,
  decision: null,
  startedAt: null,
  completion: null,
  completedAt: null,
  withdrawnAt: null,
  paused: false,
  awaitingDecisionFrom: null,
  allowedActions: [],
  blockers: {},
  ...overrides,
});

export const serviceIdentity = Object.freeze({ actorId: 'server-user', role: 'tech' });

export const serviceViewDto = (role = 'tech', overrides = {}) => ({
  revision: 8,
  actorId: serviceIdentity.actorId,
  role,
  objectId: serviceScope.objectId,
  apartmentId: serviceScope.apartmentId,
  apartmentNumber: '101',
  shipped: true,
  open: null,
  legacyServiceOpen: false,
  history: [],
  actions: {
    requestService: {
      allowed: false,
      blocker: { reason: 'FORBIDDEN', message: 'Нет права передать в сервис' },
    },
  },
  author: {
    name: 'Тестовый пользователь',
    side: ['dev', 'manager'].includes(role) ? 'developer' : 'integrator',
    origin: ['dev', 'manager'].includes(role) ? 'Застройщик' : 'Интегратор',
    decidedBy: 'Ожидает решения второй стороны',
  },
  ...overrides,
});

export const serviceCommandDto = (overrides = {}) => ({
  revision: 9,
  actorId: serviceIdentity.actorId,
  role: serviceIdentity.role,
  request: serviceRequestDto(overrides),
  message: '',
});
