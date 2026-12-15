import type { CabinetState, Row } from '../types/domain.ts';
import { captureReadyRecord } from './ready-record.ts';
import { kitDocumentModel, sealModel } from '../assembly_finish/kit-document.ts';

// Invented, consistent history for new demos only. Never reconstruct old evidence on read.
export function seedArchiveRecords(state: CabinetState) {
  for (const id of ['a5', 'a6', 'a7', 'a10', 'a9', 'a12']) {
    // Квартиры a5–a7, a9, a10 и a12 есть в демо-сиде.
    const row = state.rows.find((r) => r.id === id)!;
    const at = '2026-11-15T12:00:00Z';
    const frozen = {
      ...row,
      worker: row.worker || 'w2',
      snapshot: {
        ...row.snapshot,
        rooms: [{ id: 'room', name: 'Гостиная' }],
        positions: [
          { code: 'H1', name: 'Колонка', room: 'room', type: 'head-speaker', model: 'speaker' },
          {
            code: 'R1',
            name: 'Реле освещения',
            room: 'room',
            parent: 'H1',
            type: 'R',
            model: 'SBDV-00302',
            channels: [
              { index: 1, name: 'Основной свет', room: 'room' },
              { index: 2, name: 'Подсветка', room: 'room' },
            ],
          },
        ],
      },
      finishJournal: [
        { at, text: 'Зафиксирована проверка комплекта' },
        { at, text: 'Пломба наклеена' },
      ],
    } as Row;
    const document = kitDocumentModel(state, frozen);
    row.readySnapshot = captureReadyRecord({
      row: frozen,
      at,
      workerName: frozen.worker === 'w1' ? 'Наладчик 1' : 'Наладчик 2',
      document,
      seal: sealModel(state, frozen),
    });
  }
  const row = state.rows.find((r) => r.id === 'a7')!;
  row.residentReceivedAt = '2026-11-18T11:00:00Z';
  row.handoffReceipt = {
    receivedAt: row.residentReceivedAt,
    responsibleName: 'Менеджер Демо',
    invitationIssuedAt: '2026-11-17T10:00:00Z',
  };
}
