/**
 * Ошибка бизнес-правила области assembly_finish.
 * code — HTTP-класс контракта (CONFLICT | VALIDATION | FORBIDDEN),
 * reason — машинный код, message — дословный текст прототипа LK v8.12.
 */
export class AssemblyFinishError extends Error {
  code: string;
  reason: string;
  details: Record<string, unknown>;
  constructor(
    code: string,
    reason: string,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'AssemblyFinishError';
    this.code = code;
    this.reason = reason;
    this.details = details;
  }
}

export const conflict = (reason: string, message: string, details?: Record<string, unknown>) =>
  new AssemblyFinishError('CONFLICT', reason, message, details);
export const invalid = (reason: string, message: string, details?: Record<string, unknown>) =>
  new AssemblyFinishError('VALIDATION', reason, message, details);
