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
  status: 'Работы начаты',
  statusLabel: 'В работе',
  author: { id: 'author-1', name: 'Тестовый автор' },
  at: '2026-12-08T10:00:00.000Z',
  problem: 'Тестовый сервис: проверить датчик (демо).',
  stage: 'tests',
  worker: null,
  linkedWorkId: null,
  startedAt: '2026-12-08T10:00:00.000Z',
  completion: null,
  completedAt: null,
  paused: false,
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
    returnToService: {
      allowed: false,
      blocker: { reason: 'FORBIDDEN', message: 'Нет права вернуть комплект в работу' },
    },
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
