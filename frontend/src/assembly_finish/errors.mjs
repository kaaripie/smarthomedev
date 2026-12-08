/**
 * Ошибка бизнес-правила области assembly_finish.
 * code — HTTP-класс контракта (CONFLICT | VALIDATION | FORBIDDEN),
 * reason — машинный код, message — дословный текст прототипа LK v8.12.
 */
export class AssemblyFinishError extends Error {
  constructor(code, reason, message, details = {}) {
    super(message);
    this.name = 'AssemblyFinishError';
    this.code = code;
    this.reason = reason;
    this.details = details;
  }
}

export const conflict = (reason, message, details) =>
  new AssemblyFinishError('CONFLICT', reason, message, details);
export const invalid = (reason, message, details) =>
  new AssemblyFinishError('VALIDATION', reason, message, details);
